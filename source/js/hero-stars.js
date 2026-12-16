/*!
 * 首页头部动态繁星
 * - 繁星持续闪烁并轻微漂浮
 * - 鼠标点击处周围的星星会被推开，随后弹性回到原位
 * 只作用于 #page-header（首页头部），不影响其它区域
 */
(function () {
  'use strict';

  var CONFIG = {
    areaPerStar: 9000, // 平均每颗星占用的像素面积，越小星越密
    minStars: 110,
    maxStars: 340,
    scatterRadius: 320, // 点击影响半径（px）
    scatterForce: 26, // 点击瞬间给星星的速度
    scatterJitter: 0.35, // 推开方向上的随机偏转（弧度）
    spring: 0.05, // 回弹强度
    damping: 0.86, // 速度衰减
    ringDuration: 620 // 点击光圈持续时间（ms）
  };

  var STEP = 1000 / 60; // 物理固定步长（ms）

  var TINTS = ['#ffffff', '#ffffff', '#ffffff', '#e6fffa', '#dbeafe', '#ccfbf1'];
  var reduceMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(list) {
    return list[(Math.random() * list.length) | 0];
  }

  // 预渲染一张柔光贴图，亮星直接贴图，避免每帧创建渐变
  function makeGlowSprite(size, color) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, color);
    grad.addColorStop(0.25, color);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function HeroStars(header) {
    this.header = header;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'hero-starfield';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d');
    this.stars = [];
    this.rings = [];
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.visible = true;
    this.raf = null;
    this.running = false;
    this.lastFrame = performance.now();
    this.acc = 0;
    this.startTime = performance.now();

    this.glow = makeGlowSprite(64, 'rgba(255,255,255,0.9)');

    // 作为第一个子元素插入：位于背景图与遮罩之上，标题文字与导航之下
    header.insertBefore(this.canvas, header.firstChild);

    // 调试句柄：控制台可通过 heroStars.stars 查看或调整星星
    this.canvas.heroStars = this;

    this.resize = this.resize.bind(this);
    this.frame = this.frame.bind(this);
    this.onClick = this.onClick.bind(this);

    this.resize();
    this.bind();
    this.start();
  }

  HeroStars.prototype.bind = function () {
    var self = this;

    window.addEventListener('resize', this.resize);

    // 画布不拦截事件，因此监听页头本身，导航与标题照常可点
    this.header.addEventListener('click', this.onClick);

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            self.visible = entry.isIntersecting;
            if (self.visible) self.start();
          });
        },
        { threshold: 0 }
      ).observe(this.header);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) self.stop();
      else self.start();
    });
  };

  HeroStars.prototype.resize = function () {
    var rect = this.header.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.buildStars();
    this.draw(performance.now());
  };

  HeroStars.prototype.buildStars = function () {
    var count = Math.round((this.width * this.height) / CONFIG.areaPerStar);
    count = Math.max(CONFIG.minStars, Math.min(CONFIG.maxStars, count));

    var stars = [];
    for (var i = 0; i < count; i++) {
      // 尺寸分布：多数为小星，少数为带光晕的亮星
      var roll = Math.random();
      var size = roll > 0.93 ? rand(1.9, 2.6) : roll > 0.7 ? rand(1.2, 1.8) : rand(0.5, 1.1);

      stars.push({
        x: rand(0, this.width),
        y: rand(0, this.height),
        ox: 0, // 当前被推开的位移
        oy: 0,
        vx: 0,
        vy: 0,
        size: size,
        glow: size > 1.8,
        color: pick(TINTS),
        baseAlpha: size > 1.8 ? rand(0.75, 1) : rand(0.35, 0.8),
        twinkleSpeed: rand(0.6, 2.4),
        twinklePhase: rand(0, Math.PI * 2),
        twinkleDepth: rand(0.25, 0.6),
        floatAmp: rand(2, 7),
        floatSpeed: rand(0.15, 0.5),
        floatPhase: rand(0, Math.PI * 2),
        floatAngle: rand(0, Math.PI * 2),
        flash: 0 // 被点击波及后的短暂增亮
      });
    }
    this.stars = stars;
  };

  HeroStars.prototype.onClick = function (event) {
    var rect = this.header.getBoundingClientRect();
    this.scatter(event.clientX - rect.left, event.clientY - rect.top);
  };

  HeroStars.prototype.scatter = function (cx, cy) {
    var radius = CONFIG.scatterRadius;
    var self = this;

    this.stars.forEach(function (star) {
      var dx = star.x + star.ox - cx;
      var dy = star.y + star.oy - cy;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > radius) return;

      var falloff = 1 - dist / radius;
      var angle = Math.atan2(dy, dx) + rand(-CONFIG.scatterJitter, CONFIG.scatterJitter);
      var force = CONFIG.scatterForce * Math.pow(falloff, 1.2) * rand(0.75, 1.25);

      star.vx += Math.cos(angle) * force;
      star.vy += Math.sin(angle) * force;
      star.flash = Math.max(star.flash, falloff);
    });

    this.rings.push({ x: cx, y: cy, start: performance.now() });
    if (this.rings.length > 6) this.rings.shift();

    if (!self.raf) self.start();
  };

  HeroStars.prototype.start = function () {
    if (this.running || document.hidden || !this.visible) return;
    this.running = true;
    this.raf = requestAnimationFrame(this.frame);
  };

  HeroStars.prototype.stop = function () {
    this.running = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  };

  // 单一循环：running 标记保证任何时候只有一条 rAF 链在跑，
  // 避免点击/可见性变化时重复启动导致循环数成倍增长
  HeroStars.prototype.frame = function (now) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    this.draw(now);
  };

  // 单步物理（1/60 秒）：弹簧回位 + 增亮衰减
  HeroStars.prototype.stepPhysics = function () {
    var spring = CONFIG.spring;
    var damping = CONFIG.damping;

    for (var i = 0; i < this.stars.length; i++) {
      var star = this.stars[i];

      if (star.ox !== 0 || star.oy !== 0 || star.vx !== 0 || star.vy !== 0) {
        star.vx += -star.ox * spring;
        star.vy += -star.oy * spring;
        star.vx *= damping;
        star.vy *= damping;
        star.ox += star.vx;
        star.oy += star.vy;

        if (
          Math.abs(star.ox) < 0.05 &&
          Math.abs(star.oy) < 0.05 &&
          Math.abs(star.vx) < 0.05 &&
          Math.abs(star.vy) < 0.05
        ) {
          star.ox = star.oy = star.vx = star.vy = 0;
        }
      }

      if (star.flash > 0) {
        star.flash = Math.max(0, star.flash - 0.02);
      }
    }
  };

  HeroStars.prototype.draw = function (now) {
    var ctx = this.ctx;
    var t = (now - this.startTime) / 1000;
    var self = this;

    // 物理按固定 1/60 秒步长积分，使散开效果与屏幕刷新率无关
    var dt = Math.min(now - this.lastFrame, 100);
    this.lastFrame = now;
    this.acc += dt;
    var steps = 0;
    while (this.acc >= STEP && steps < 6) {
      this.stepPhysics();
      this.acc -= STEP;
      steps++;
    }
    if (steps === 6) this.acc = 0;

    ctx.clearRect(0, 0, this.width, this.height);

    this.stars.forEach(function (star) {
      var x = star.x + star.ox;
      var y = star.y + star.oy;

      if (!reduceMotion) {
        x += Math.cos(star.floatAngle) * Math.sin(t * star.floatSpeed + star.floatPhase) * star.floatAmp;
        y += Math.sin(star.floatAngle) * Math.sin(t * star.floatSpeed + star.floatPhase) * star.floatAmp;
      }

      var alpha = star.baseAlpha;
      if (!reduceMotion) {
        alpha *= 1 - star.twinkleDepth * (0.5 + 0.5 * Math.sin(t * star.twinkleSpeed + star.twinklePhase));
      }
      alpha = Math.min(1, alpha + star.flash * 0.6);

      var r = star.size * (1 + star.flash * 0.6);

      if (star.glow) {
        ctx.globalAlpha = alpha * 0.55;
        var g = r * 7;
        ctx.drawImage(self.glow, x - g / 2, y - g / 2, g, g);
      }

      ctx.globalAlpha = alpha;
      ctx.fillStyle = star.color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    });

    // 点击光圈
    this.rings = this.rings.filter(function (ring) {
      var p = (now - ring.start) / CONFIG.ringDuration;
      if (p >= 1) return false;
      var ease = 1 - Math.pow(1 - p, 3);
      ctx.globalAlpha = 0.28 * (1 - p);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, CONFIG.scatterRadius * 0.85 * ease, 0, Math.PI * 2);
      ctx.stroke();
      return true;
    });

    ctx.globalAlpha = 1;
  };

  function boot() {
    var header = document.getElementById('page-header');
    // 仅首页（full_page）启用；其它页面即使复用同一张 banner 也不加繁星
    if (!header || !header.classList.contains('full_page')) return;
    if (document.getElementById('hero-starfield')) return;
    new HeroStars(header);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // pjax 切换页面后重新挂载
  document.addEventListener('pjax:complete', boot);
})();

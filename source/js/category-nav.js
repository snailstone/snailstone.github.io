/*!
 * 首页分类标签栏：点击标签在页内即时筛选文章，不跳转、不刷新
 * 数据来自构建期生成的 /js/category-nav-data.js（覆盖全站所有分类）
 */
(function () {
  'use strict';

  var nav = window.SNAILSTONE_CATEGORY_NAV;
  if (!nav || !nav.categories || !nav.categories.length) return;

  // 统一成带结尾斜杠的站内路径，便于和卡片上的分类链接比对
  function normalize(path) {
    try {
      var p = decodeURIComponent(new URL(path, window.location.origin).pathname);
      return p.charAt(p.length - 1) === '/' ? p : p + '/';
    } catch (e) {
      return path;
    }
  }

  function cardCategories(card) {
    var links = card.querySelectorAll('.article-meta__categories');
    var out = [];
    for (var i = 0; i < links.length; i++) {
      out.push(normalize(links[i].getAttribute('href')));
    }
    return out;
  }

  function makeChip(label, path, count) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-nav__chip';
    btn.setAttribute('data-cat', path);
    btn.setAttribute('aria-pressed', 'false');
    btn.appendChild(document.createTextNode(label));

    var num = document.createElement('span');
    num.className = 'cat-nav__count';
    num.textContent = count;
    btn.appendChild(num);
    return btn;
  }

  function boot() {
    var header = document.getElementById('page-header');
    if (!header || !header.classList.contains('full_page')) return; // 仅首页

    var host = document.getElementById('recent-posts');
    if (!host || document.getElementById('cat-nav')) return;

    var cards = Array.prototype.slice.call(host.querySelectorAll('.recent-post-item'));
    if (!cards.length) return;

    var bar = document.createElement('div');
    bar.className = 'cat-nav';
    bar.id = 'cat-nav';

    var chips = document.createElement('div');
    chips.className = 'cat-nav__chips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', '按分类筛选文章');

    chips.appendChild(makeChip('全部', '', nav.total));
    nav.categories.forEach(function (cat) {
      chips.appendChild(makeChip(cat.name, normalize(cat.url), cat.count));
    });

    var hint = document.createElement('p');
    hint.className = 'cat-nav__hint';
    hint.hidden = true;

    bar.appendChild(chips);
    bar.appendChild(hint);

    var items = host.querySelector('.recent-post-items');
    host.insertBefore(bar, items || host.firstChild);

    var pagination = document.querySelector('.layout .pagination');

    function apply(path) {
      var visible = 0;

      cards.forEach(function (card) {
        var show = true;
        if (path) {
          // 父级分类也应匹配到其子分类下的文章
          show = cardCategories(card).some(function (c) {
            return c === path || c.indexOf(path) === 0;
          });
        }
        card.classList.toggle('is-cat-hidden', !show);
        if (show) visible++;
      });

      var all = chips.querySelectorAll('.cat-nav__chip');
      for (var i = 0; i < all.length; i++) {
        var active = all[i].getAttribute('data-cat') === path;
        all[i].classList.toggle('is-active', active);
        all[i].setAttribute('aria-pressed', active ? 'true' : 'false');
      }

      // 首页有分页时，筛选结果不完整，提示实际总数
      var cat = null;
      nav.categories.forEach(function (c) {
        if (normalize(c.url) === path) cat = c;
      });

      if (cat && visible < cat.count) {
        hint.textContent =
          '「' + cat.name + '」共 ' + cat.count + ' 篇，' +
          (visible ? '本页显示 ' + visible + ' 篇' : '本页没有') + '。';
        hint.hidden = false;
      } else {
        hint.hidden = true;
      }

      // 筛选期间分页器无意义
      if (pagination) pagination.hidden = !!path;
    }

    chips.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.cat-nav__chip') : null;
      if (!btn) return;
      apply(btn.getAttribute('data-cat'));
    });

    apply('');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  document.addEventListener('pjax:complete', boot);
})();

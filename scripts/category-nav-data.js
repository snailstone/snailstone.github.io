'use strict';

// 生成首页分类导航的数据：全部分类及其文章数、链接。
// 产出 /js/category-nav-data.js，供 source/js/category-nav.js 读取。
// 放在构建期生成，是为了让标签栏覆盖全站所有分类，
// 而不只是当前这一页文章里出现过的分类。
hexo.extend.generator.register('category-nav-data', function (locals) {
  const urlFor = hexo.extend.helper.get('url_for');

  const categories = locals.categories
    .filter(cat => cat.length > 0)
    .map(cat => ({
      name: cat.name,
      url: urlFor.call(hexo, cat.path),
      count: cat.length
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));

  const payload = {
    total: locals.posts.length,
    categories: categories
  };

  return {
    path: 'js/category-nav-data.js',
    data: 'window.SNAILSTONE_CATEGORY_NAV = ' + JSON.stringify(payload) + ';'
  };
});

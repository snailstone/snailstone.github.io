'use strict';

// Hexo's index generator produces no page when there are zero published posts.
// Keep the themed home page available while all posts are drafts or removed.
hexo.extend.generator.register('empty-home', function (locals) {
  if (locals.posts.length > 0) return;

  return {
    path: 'index.html',
    layout: ['index', 'archive'],
    data: {
      base: '',
      total: 1,
      current: 1,
      current_url: '/',
      posts: locals.posts,
      prev: 0,
      prev_link: '',
      next: 0,
      next_link: '',
      __index: true
    }
  };
});

// The archive generator also produces no page when there are no posts.
hexo.extend.generator.register('empty-archive', function (locals) {
  if (locals.posts.length > 0) return;

  const dir = hexo.config.archive_dir.endsWith('/')
    ? hexo.config.archive_dir
    : hexo.config.archive_dir + '/';

  return {
    path: dir + 'index.html',
    layout: ['archive', 'index'],
    data: {
      archive: true,
      base: dir,
      total: 1,
      current: 1,
      current_url: dir,
      posts: locals.posts,
      prev: 0,
      prev_link: '',
      next: 0,
      next_link: ''
    }
  };
});

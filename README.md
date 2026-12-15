# SnailStone 的个人博客

基于 [Hexo](https://hexo.io/) + [Butterfly](https://butterfly.js.org/) 主题的个人博客，通过 GitHub Actions 自动构建并部署到 GitHub Pages。

- 网站地址：https://snailstone.github.io
- 源码仓库：https://github.com/snailstone/snailstone.github.io

## 写新文章

在项目目录下执行：

```bash
npx hexo new "文章标题"
```

这会在 `source/_posts/` 下生成一个 Markdown 文件。用 Typora、Obsidian、VS Code 等编辑器打开它，在最上面填写 front-matter：

```yaml
---
title: 文章标题
date: 2026-12-15 21:00:00
tags:
  - 标签一
categories:
  - 分类一
description: 文章的简短摘要
---
```

正文直接写 Markdown 即可。图片可以放在 `source/img/`，引用时写 `/img/图片名.png`。

## 发布

```bash
git add .
git commit -m "post: 新文章标题"
git push
```

推送到 `main` 分支后，GitHub Actions 会自动执行 `npm ci` 和 `npm run build`，然后将生成的 `public/` 目录发布到 GitHub Pages。通常 1～2 分钟后即可访问网站。

## 本地预览

```bash
npm install
npm run server
```

然后打开 http://localhost:4000 查看效果。

## 其他命令

```bash
npm run clean     # 清理缓存和 public 目录
npm run build     # 生成静态文件到 public 目录
```

## 目录结构

```text
├── .github/workflows/pages.yml   # GitHub Pages 自动部署
├── _config.yml                   # 站点基础配置
├── _config.butterfly.yml         # Butterfly 主题配置
├── package.json                  # 依赖与脚本
├── source/
│   ├── _posts/                   # 文章（Markdown）
│   ├── about/                    # 关于页面
│   ├── categories/               # 分类页面
│   ├── tags/                     # 标签页面
│   └── img/                      # 图片、头像、banner
└── public/                       # 构建产物（不提交到 Git）
```

## 主题

主题以 npm 包 `hexo-theme-butterfly` 安装。站点级主题配置在 `_config.butterfly.yml`，更新主题后可以对照 `node_modules/hexo-theme-butterfly/_config.yml` 合并新增配置项。

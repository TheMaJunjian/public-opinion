# 公论 · GitHub Pages

[中文体验](https://themajunjian.github.io/public-opinion/) · [English](https://themajunjian.github.io/public-opinion/en/)

本目录在 `main` 上维护。两个入口共用模板和浏览器内的模拟投票逻辑。页面只加载本站静态资源，点击「进入公论」才会前往 [gonglun.xyz](https://gonglun.xyz/)。投票不会访问实际账户，也不依赖后端或 `VITE_API_BASE_URL`。

## 本地验证

在仓库根目录运行以下命令。构建和测试只需要 Node.js 24，预览命令需要 Python 3。

```sh
node --test pages/site.test.mjs
node pages/build.mjs pages/dist/public-opinion
python -m http.server 8080 --bind 127.0.0.1 --directory pages/dist
```

打开 [中文](http://127.0.0.1:8080/public-opinion/) 或 [English](http://127.0.0.1:8080/public-opinion/en/)。保留仓库子路径，方便检查相对链接和语言切换。测试包含三种表态、两次结算、平局退回投入、协议费、链接和发布文件清单。示例数据与[应用内示例](https://github.com/TheMaJunjian/public-opinion/blob/codex/issue-first-discussions/frontend/src/pages/discussion/exampleSettlement.ts)保持一致。更新规则时请同时核对两处。

## 发布

- 推送 `pages/**` 或 `.github/workflows/deploy-pages.yml` 的改动到 `main` 会触发发布。向 `main` 提交的相关拉取请求只执行测试和构建。
- 也可在 [Actions](https://github.com/TheMaJunjian/public-opinion/actions/workflows/deploy-pages.yml) 中选择 `main` 手动运行。部署后会读取两个线上页面的 `gonglun-revision`，核对它们是否对应本次提交。
- 构建器将两种语言的 HTML、站点地图、404 页和带内容指纹的资源写入独立的临时目录。工作流只上传这个目录。此流程与服务器镜像发布、生产数据库和服务器更新脚本相互独立。

## 资源

`conversation.webp` 为本页制作的插画，`gonglun.svg` 沿用公论标志。中文标题使用自托管的 [Noto Serif SC](https://fonts.google.com/specimen/Noto+Serif+SC) 800 字形子集，授权文件见 [OFL.txt](assets/OFL.txt)。改动中文标题时请检查新增字形。

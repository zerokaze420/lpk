# 浏览器 LPK v2 项目索引与打包器

页面只提供搜索。搜索结果显示应用名、包 ID、引用的 GitHub 仓库和下载按钮。点击下载时，浏览器读取该项目固定提交的文件，交给 Rust/Wasm 生成 LPK；没有运行时后端，也不嵌入容器镜像。

在线页面：`https://zerokaze420.github.io/lpk/`。仓库的 GitHub Pages 发布源应设为 **GitHub Actions**。

## 索引怎样生成

GitHub Actions 在推送和每日定时任务中运行 `tools/catalog.mjs`，生成静态 `catalog.json`。脚本通过 GitHub 仓库搜索和 `tools/manual.txt` 收集候选，再用 GraphQL 检查默认分支的 `package.yml`、`lzc-manifest.yml` 和 `lzc-build.yml`；用 Git tree API 列出图标与 `contentdir` 文件。每条索引记录都指向固定 commit，浏览器下载的是该版本的原始文件。

普通清单由原生 Rust `catalog-lint` 解析 YAML、校验包 ID 和子域名。遇到模板或 Rust 无法确定的 YAML 形式时，索引任务回退到 `lzc-cli project lint`。索引只使用 lint 的通过/失败结果；商店警告仍由原项目保留。Rust YAML 解析器的两个依赖以原许可证放在 `vendor/`，便于离线复现构建。

只收录现有打包器能处理的项目：LPK v2 元数据齐全、远程镜像、不需要 `buildscript`、内嵌镜像、条件预处理或构建期变量；静态内容最多 100 个文件、20 MiB。项目可以包含图标、`contentdir` 和 `lzc-deploy-params.yml`。搜索不到就显示没有结果，不会猜镜像或端口。

仓库自带三个真实公开项目的索引种子，供本地测试和首次部署使用；部署时 Actions 会重新生成完整索引。

## 本地运行

需要 Rust、`wasm32-unknown-unknown` target、LLVM `wasm-ld`、Node.js 和一个静态 HTTP 服务。

```sh
cargo test
cargo build --release --target wasm32-unknown-unknown
cargo test --features native-lint --bin catalog-lint
cargo build --release --features native-lint --bin catalog-lint
node tests/smoke.mjs
node tests/ui.mjs
cp target/wasm32-unknown-unknown/release/browser_lpk.wasm web/
python3 -m http.server 8000 --directory web
```

打开 `http://localhost:8000`。要重新采集公开仓库，设置 `GH_TOKEN` 后运行 `node tools/catalog.mjs web/catalog.json`。

## LPK 格式与限制

Rust 核心生成未压缩 tar 格式 LPK，根目录包含 `package.yml`、`manifest.yml`，并按项目加入 `icon.png`、`content.tar`、`deploy_params.yml`。这与本机 `lzc-cli 2.0.8` 的无内嵌镜像构建路径一致；已用真实的 Adminer 项目与 `lzc-cli project release` 对照，并经 `lzc-cli lpk info` 读取。

索引任务在 GitHub Actions 运行，所以**索引采集不是浏览器计算**；搜索与 LPK 打包在浏览器运行。GitHub 原始文件下载取决于网络和跨域访问。部分项目引用 Docker Hub 等第三方镜像，`lzc-cli lpk lint` 会提示应用商店要求 `registry.lazycat.cloud` 镜像；本工具保留原项目的镜像引用，不改写其部署配置。

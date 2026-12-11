# 浏览器 LPK v2 打包器

纯前端工具：只输入应用名称，浏览器搜索 Docker Hub、读取镜像配置中的端口，由 Rust/Wasm 在本地生成 LPK v2。没有应用服务器，也不下载或内嵌容器镜像。

## 在线使用

启用仓库的 GitHub Pages **GitHub Actions** 发布源后，页面位于 `https://zerokaze420.github.io/lpk/`。每次推送 `main` 自动重新构建和发布。

## 本地开发

需要 Rust、`wasm32-unknown-unknown` target 和 LLVM `wasm-ld`。运行：

```sh
cargo test
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/browser_lpk.wasm web/
python3 -m http.server 8000 --directory web
```

打开 `http://localhost:8000`。不要直接用 `file://` 打开，Worker 和 Wasm 需要 HTTP 服务。

## 产物格式

按照本机 `lzc-cli 2.0.8` 的 v2 构建源码，生成未压缩 tar 格式 `.lpk`，包含：

- `package.yml`：包 ID、版本等静态元数据。
- `manifest.yml`：运行配置和远程镜像引用。
- `icon.png`：可选。
- `content.tar`：选择本地静态文件目录时生成。

当前单输入模式只生成 `package.yml` 和 `manifest.yml`，不生成 `content.tar`。此工具不执行 `buildscript`、Dockerfile 或镜像构建。浏览器从 OCI 镜像配置的 `ExposedPorts` 选择 HTTP 端口；镜像未声明明确端口时会停止并说明原因。镜像需要由目标微服自行拉取；实际运行可能仍需镜像文档中的环境变量和挂载。

## 性能与限制

搜索使用 Docker Hub 公开 API，端口读取使用 Docker Registry API；两者受浏览器跨域策略和服务可用性影响。打包运行在 Worker 内，不阻塞界面。LPK 只包含 YAML，远程镜像大小不影响打包时间。

本机 `lzc-cli project lint` 对 Docker Hub 镜像给出商店发布警告：`application.image` 必须以 `registry.lazycat.cloud` 开头。Docker Hub 搜索适合发现镜像；发布到应用商店前，需要将镜像推送到懒猫镜像仓库并在配置中改为该仓库地址。本项目只制作 LPK；具体远程镜像地址是否被目标微服接受，需要在目标设备上安装验证。

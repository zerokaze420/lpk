# 浏览器 LPK v2 打包器

纯前端工具：Docker Hub 搜索或手动输入远程镜像地址，填写端口和应用信息，由 Rust/Wasm 在浏览器本地生成 LPK v2。没有应用服务器，也不下载或内嵌容器镜像。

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

`content.tar` 中的路径相对于选择的目录。此工具不执行 `buildscript`、Dockerfile 或镜像构建。镜像需要由目标微服自行拉取；请根据镜像文档确认端口、环境变量、挂载和入口路由。界面允许编辑生成的 YAML。

## 性能与限制

搜索使用 Docker Hub 公开 API，受浏览器跨域策略和服务可用性影响，始终可以手动输入镜像。打包运行在 Worker 内，不阻塞界面。当前实现将输入文件和生成的 tar 保存在内存中，输入总量限制为 512 MiB；较大的静态目录应使用本地 `lzc-cli` 打包。处理时间与本地文件总量线性相关，远程镜像大小不影响打包时间。

本机 `lzc-cli project lint` 对 Docker Hub 镜像给出商店发布警告：`application.image` 必须以 `registry.lazycat.cloud` 开头。Docker Hub 搜索适合发现镜像；发布到应用商店前，需要将镜像推送到懒猫镜像仓库并在配置中改为该仓库地址。本项目只制作 LPK；具体远程镜像地址是否被目标微服接受，需要在目标设备上安装验证。

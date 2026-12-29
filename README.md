# LPK

收集并展示公开的 LPK V1/V2 项目，在浏览器中打包下载。

采集器优先读取仓库根目录的 `package.yml`（V2）。若该文件不存在，则从 `lzc-manifest.yml` 或构建配置指定的 `manifest.yml` 顶层读取 `package` 和 `version`（V1）。下载时保留原始清单，V1 使用 ZIP，V2 使用 TAR。旧索引中无 `lpkVersion` 的记录按 V2 处理。

两个版本均只支持可直接打包的项目，暂不执行构建脚本或打包内嵌镜像。静态内容最多 100 个文件，合计不超过 20 MiB。

运行 `cargo build --release --locked --target wasm32-unknown-unknown` 后，可用 `node tests/v1.mjs` 对照官方 CLI 验证 V1 包内容（需要 lzc-cli 2.x 和 Python 3.9+）。该测试不会向设备安装应用。

协议：[MIT](LICENSE)。

## 致谢

感谢 [懒猫云开发文档](https://developer.lazycat.cloud/) 与 [lzc-cli](https://www.npmjs.com/package/@lazycatcloud/lzc-cli) 提供格式参考、[fzakaria/omniflake](https://github.com/fzakaria/omniflake) 启发索引设计、[懒猫应用商店](https://lazycat.cloud/appstore) 提供界面参考，以及所有公开 LPK 项目的作者。

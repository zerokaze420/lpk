# LPK

在浏览器中即时搜索公开的 LPK v2 项目，并用 Rust/Wasm 从固定提交的源文件打包下载，不内嵌容器镜像。

统计页按来源、作者聚合，并用每日提交的 `web/history.jsonl` 绘制趋势；页面主题参考懒猫应用商店。索引每天增量刷新，周日或手动触发时做一次全量仓库发现。

协议：[MIT](LICENSE)。

## 致谢

感谢 [懒猫云开发文档](https://developer.lazycat.cloud/) 与 [lzc-cli](https://www.npmjs.com/package/@lazycatcloud/lzc-cli) 提供格式参考、[fzakaria/omniflake](https://github.com/fzakaria/omniflake) 启发索引设计、[懒猫应用商店](https://lazycat.cloud/appstore) 提供界面参考，以及所有公开 LPK 项目的作者。

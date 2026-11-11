# Enterprise Analytics Agent 开发约定

本目录是项目独立源码根目录。工程代码、设计文档和运行脚本均由此目录维护。
`sources/` 如有资料，按只读参考材料处理；不要修改同步来源原文。
M0.1/M0.2/M0.3 已冻结文档保留，当前范围与状态见 docs/ROADMAP.md。
未经明确要求，不进入 M1.2 或实现 Agent 业务。

## 本机环境与依赖

- 复用已安装的 Node、pnpm、Git、Python 与 uv；先检查版本，不擅自升级、全局安装或修改 shell 配置。
- 发现不满足项目要求的版本时，先告知具体差异和方案，得到用户确认后再操作。
- 未经用户确认，不联网下载新工具、Python 解释器、依赖包或浏览器资源。
- 可以复用已有本机缓存进行离线安装；资源缺失则停止安装并列出缺项，不自动回退联网。
- Node 依赖只装在项目 node_modules，Python 依赖只装在 apps/agent/.venv，缓存放在 .local。
- uv 必须禁止自动下载 Python（UV_PYTHON_DOWNLOADS=never）；不向系统 Python 安装项目依赖。
- node_modules、.venv、.local、dist、真实 .env 不提交 Git；保留两份依赖锁文件。
- 工程不能引用已废弃的旧项目目录；全局已安装的运行时工具不属于旧项目资源。

## 验证与交付

实际执行适用的 build、typecheck、pytest 和服务检查，如实记录警告与环境限制。
不虚构测试通过。数据库/模型未连接不能宣称产品已就绪。
仅在新目录验证通过且完整保留源码/文档后，才允许按用户授权删除旧工程副本。

# Enterprise Analytics Agent 开发约定

本目录是项目独立源码根目录。工程代码、设计文档和运行脚本均由此目录维护。
`sources/` 如有资料，按只读参考材料处理；不要修改同步来源原文。
M0.1/M0.2/M0.3 已冻结文档保留，当前范围与状态见 docs/ROADMAP.md。

## 本机环境与依赖

- 复用已安装的 Node、pnpm、Git、Python 与 uv；先检查版本，不擅自升级、全局安装或修改 shell 配置。
- 发现不满足项目要求的版本时，先告知具体差异和方案，得到用户确认后再操作。
- 未经用户确认，不联网下载新工具、Python 解释器、依赖包或浏览器资源。
- 可以复用已有本机缓存进行离线安装；资源缺失则停止安装并列出缺项，不自动回退联网。
- Node 依赖只装在项目 node_modules，Python 依赖只装在 apps/agent/.venv，缓存放在 .local。
- uv 必须禁止自动下载 Python（UV_PYTHON_DOWNLOADS=never）；不向系统 Python 安装项目依赖。
- node_modules、.venv、.local、dist、真实 .env 不提交 Git；保留两份依赖锁文件。
- 工程不能引用已废弃的旧项目目录；全局已安装的运行时工具不属于旧项目资源。

## 协作执行护栏

遵循 [协作协议 V2](docs/engineering/AI_COLLABORATION_PROTOCOL.md)和 [Git 工作流 V1.1](docs/engineering/GIT_WORKFLOW.md)。Main 对单个 Task 的一次明确授权必须覆盖目标、边界、唯一活动写者和验收标准；未授权范围不得实施。暂停任务只有 Main 明确恢复后才能继续。

M1.4-02（`da78e78`）与 M1.4-03（`74d5c4c`）已验收并提交，标准 API 与全项目类型检查 PASS，R-02 已解决，AT-17/18 保持 NOT VERIFIED，见 [Roadmap](docs/ROADMAP.md#m14-03-accepted)。[AGENT-S01-A-01](docs/milestones/AGENT_S01_A_01_ACCEPTANCE.md) 已由 Main 验收并提交（`fbdb336`，Task **DONE**），独立 QA 的 EV-01～18 全部 PASS。[S01-A V1.0](docs/milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)保留冻结版本，后续 Task 须单独授权。

所有 Web、Node、Agent、QA 工程 Work Thread 必须使用真实 Git 工作树 `/Users/tingyi/Documents/workSpace/tingyi/enterprise-analytics-agent` 的 `main` 分支。Git Commit 的决策与授权权限仅属于 Main；Work / Codex 不得主动提交，仅可在 Main 针对当前 Task 明确下达提交指令后代为执行。协作采用共享 `main` 工作树、单活动写者、多角色异步协作。ChatGPT 项目镜像只能作为参考，不得代替真实 Git 工作树执行工程修改或 Git 验收；真实仓库无法访问时必须停止并报告，不得自行改用镜像目录。

每个工程 Work Thread 开始实施或 QA 前，必须在真实仓库只读确认 Git 根目录与指定路径一致、当前分支为 `main`，并记录完整 HEAD、staged / unstaged / untracked 状态及已有改动。路径、分支或工作区状态不符合预期时停止并报告 Main；不得擅自清理、覆盖或恢复未提交改动。

同一工作区同一时刻只允许一个活动写者；交接后停止写入，Main QA / 暂存 / commit 期间暂停其他写入。

Work / Codex 禁止主动执行 git add、commit、push、tag（包括间接执行）；仅可在 Main 针对当前 Task 明确指定动作与文件后执行，且授权不从历史或其他 Task 继承。任务完成后默认保留未提交改动，按协议交接变更、验证、风险和 Git 状态并停止写入。Main 负责最终验收和提交决策，明确选择文件、检查 staged diff，并亲自执行或明确命令 Work / Codex 代为 commit；未经 Main QA + Main 授权的 commit 不算正式交付。

## 验证与交付

实际执行适用的 build、typecheck、pytest 和服务检查，如实记录警告与环境限制。
不虚构测试通过。数据库/模型未连接不能宣称产品已就绪。
仅在新目录验证通过且完整保留源码/文档后，才允许按用户授权删除旧工程副本。

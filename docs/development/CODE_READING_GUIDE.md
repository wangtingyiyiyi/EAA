# M1.1 历史代码导读与协作学习约定

归档日期：2026-11-12。面向已有前端经验、正在学习服务端的项目维护者。
[阶段归档](../milestones/M1.1_ARCHIVE.md) · [架构](../architecture/ENGINEERING_ARCHITECTURE.md) · [开发操作](LOCAL_DEVELOPMENT.md)

本文是 M1.1 归档时的代码与文件职责快照，不作为当前完整仓库结构清单维护。文中的“当前”、M1.2 未启动及 `sources/` 为空均按 2026-11-12 归档时点理解；当前阶段状态以 [Roadmap](../ROADMAP.md) 为准。

## 1. 推荐阅读路径

先沿真实健康请求阅读，不从目录名猜职责：

1. [App.tsx](../../apps/web/src/App.tsx)：点击按钮如何发 fetch、怎样更新界面。
2. [Vite 配置](../../apps/web/vite.config.ts)：为什么浏览器访问 5173，却由 3001 提供接口。
3. [Node app.ts](../../apps/api/src/app.ts)：app.get 注册规则，fetch 实际访问 Python；错误如何转换为 503。
4. [Node index.ts](../../apps/api/src/index.ts)：配置、应用工厂、监听端口，与路由逻辑分开。
5. [Python main.py](../../apps/agent/app/main.py)：FastAPI 注册 /health，HealthResponse 是数据模型。
6. [shared 类型](../../packages/shared/src/index.ts)：双方约定的形状；类型不自动校验真实 JSON。
7. [API 测试](../../apps/api/tests/health.test.ts)：受控上游如何证明失败边界。
8. [根 scripts](../../package.json)：追踪 check-env → shared build → dev.mjs，再阅读启动和清理函数。

Node 是 JS 运行时，后端是一种职责；Express 与 FastAPI 是框架。浏览器和 Node 的 JS 环境能力不同。
Python 由 Uvicorn 提供 HTTP 运行入口。前后端/服务之间通过网络契约连接，不通过函数名直接跨语言调用。

## 2. 已讨论并校正的关键概念

- `/api/health` 不调用 Python；Python 停止后它仍可 200，`/api/health/system` 捕获异常后会明确返回 503。
- Python 停止通常连接拒绝；不响应才可能超时；收到非 2xx 才走 Agent HTTP failure 判断，不能把三者混为一谈。
- `pnpm dev` 是 package.json 中的命令名称，不要求有 dev.mjs 文件。前端的 dev 是直接调用 Vite。
- pnpm 根据 workspace 发现目录，再根据 package.json.name 找到 @eaa/shared；包名和目录名不等价。
- `import type` 被转换工具去掉，与 outDir 无关；.d.ts 用于类型检查，不作为 JS 程序执行。
- 当前 shared 的 dist 入口用于一致的类型解析；纯类型的开发转换不保证需要读取该声明，所以不能断言没 dist 一定无法启动。
- 修改 shared 要重建并检查消费者；当前没有自动监听构建。构建包成功不证明消费者兼容。
- Node 的 await 网络操作不阻塞整个服务；耗时同步计算仍可能占用主 JS 执行线程。
- Monorepo 不是 AI 时代才出现的技术，也不等于前后端未分离；仓库、进程和部署是不同边界。
- build、类型检查、打包、运行、部署不是同义词。Python 当前可交付源码与锁文件，不必生成 dist。

## 3. M1.1 归档时的全部文件职责

以下仅覆盖 M1.1 归档完成时的全部跟踪/新增源码与文档文件，不包含依赖、缓存、生成物和 .git，也不代表后续里程碑新增的当前完整仓库结构。
文件名与目录不是必须记忆的目标；能解释一段行为应在哪个边界中修改更重要。

| 文件（相对根目录） | 职责 |
| --- | --- |
| [.env.example](../../.env.example) | 端口、地址、数据库与模型预留字段；不是实际凭据。 |
| [.gitignore](../../.gitignore) | 排除依赖、虚拟环境、真实 .env、缓存和构建产物。 |
| [.node-version](../../.node-version) | 记录已验证的 Node 版本。 |
| [.npmrc](../../.npmrc) | pnpm registry、项目 store 与 peer 依赖检查。 |
| [.python-version](../../.python-version) | 项目默认 Python 3.11。 |
| [AGENTS.md](../../AGENTS.md) | AI 协作、范围、环境保护与验证约束。 |
| [README.md](../../README.md) | 根运行说明与归档入口。 |
| [apps/agent/README.md](../../apps/agent/README.md) | Python 服务范围与操作简述。 |
| [apps/agent/app/__init__.py](../../apps/agent/app/__init__.py) | 将 app 标记为常规 Python 包；当前为空。 |
| [apps/agent/app/main.py](../../apps/agent/app/main.py) | FastAPI 应用、Pydantic 健康响应模型与 GET /health。 |
| [apps/agent/pyproject.toml](../../apps/agent/pyproject.toml) | Python 版本、运行/测试依赖和 pytest 配置。 |
| [apps/agent/tests/test_health.py](../../apps/agent/tests/test_health.py) | 健康契约和未实现业务路由 404 的测试。 |
| [apps/agent/uv.lock](../../apps/agent/uv.lock) | Python 依赖锁定结果。 |
| [apps/api/package.json](../../apps/api/package.json) | Express、tsx、API 启动/构建/测试入口。 |
| [apps/api/prisma/README.md](../../apps/api/prisma/README.md) | Prisma 接入位置与数据库边界说明，非 ORM 实现。 |
| [apps/api/src/app.ts](../../apps/api/src/app.ts) | 创建 Express 应用、注册健康路由、访问 Python、处理 503。 |
| [apps/api/src/index.ts](../../apps/api/src/index.ts) | 读取/校验配置、监听 API 端口、处理退出信号。 |
| [apps/api/tests/health.test.ts](../../apps/api/tests/health.test.ts) | 受控 HTTP 上游的五种正常/失败情形测试。 |
| [apps/api/tsconfig.check.json](../../apps/api/tsconfig.check.json) | 扩展 API 配置，把 tests 纳入无输出类型检查。 |
| [apps/api/tsconfig.json](../../apps/api/tsconfig.json) | NodeNext 编译配置，src 输出到 dist。 |
| [apps/web/index.html](../../apps/web/index.html) | HTML 页面入口与 React 挂载节点。 |
| [apps/web/package.json](../../apps/web/package.json) | React/Ant Design/ECharts/Vite 依赖与应用命令。 |
| [apps/web/src/App.tsx](../../apps/web/src/App.tsx) | 健康请求、交互状态、成功/错误提示与 ECharts 生命周期。 |
| [apps/web/src/main.tsx](../../apps/web/src/main.tsx) | React 挂载、StrictMode、全局样式。 |
| [apps/web/src/style.css](../../apps/web/src/style.css) | 布局、背景、图表高度与响应式样式。 |
| [apps/web/tsconfig.json](../../apps/web/tsconfig.json) | 浏览器/JSX/Vite 配置的 TS 检查。 |
| [apps/web/vite.config.ts](../../apps/web/vite.config.ts) | 开发监听、React 插件、/api 开发及预览代理。 |
| [docs/README.md](../README.md) | 文档索引、来源与变更记录。 |
| [docs/ROADMAP.md](../ROADMAP.md) | 设计与工程阶段状态；在本导读归档时明确 M1.2 未启动，当前状态以其最新正文为准。 |
| [docs/architecture/BUSINESS_DATA_MODEL.md](../architecture/BUSINESS_DATA_MODEL.md) | M0.2 业务实体、金额/时间口径与数据目标。 |
| [docs/architecture/DATABASE_DESIGN.md](../architecture/DATABASE_DESIGN.md) | M0.3 五表、字段、约束与 Prisma/DTO 设计。 |
| [docs/architecture/ENGINEERING_ARCHITECTURE.md](../architecture/ENGINEERING_ARCHITECTURE.md) | M1.1 现有技术栈、职责、通信和构建架构。 |
| [docs/architecture/ER_DIAGRAM.md](../architecture/ER_DIAGRAM.md) | 五表关系及约束责任图。 |
| [docs/architecture/QUERY_AND_INDEX_DESIGN.md](../architecture/QUERY_AND_INDEX_DESIGN.md) | 受控查询、精度、索引与后续核验设计。 |
| [docs/decisions/ADR-001-v1-scope.md](../decisions/ADR-001-v1-scope.md) | V1 产品范围与取舍的决策记录。 |
| [docs/decisions/ADR-002-database-design.md](../decisions/ADR-002-database-design.md) | 数据库设计冻结和数据访问边界决策。 |
| [docs/decisions/ADR-003-monorepo-engineering.md](../decisions/ADR-003-monorepo-engineering.md) | 已实施工程选择、代价与变更方式。 |
| [docs/development/CODE_READING_GUIDE.md](CODE_READING_GUIDE.md) | 完整文件职责及后端学习路径。 |
| [docs/development/LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) | 本机环境、命令、脚本与交付方式。 |
| [docs/milestones/M1.1_ARCHIVE.md](../milestones/M1.1_ARCHIVE.md) | 阶段归档入口、代码基线、证据与边界。 |
| [docs/product/MVP_SCOPE.md](../product/MVP_SCOPE.md) | 已确认范围、可选及后续能力。 |
| [docs/product/PRD.md](../product/PRD.md) | 目标用户、场景、交互与历史正文缺口。 |
| [docs/testing/ACCEPTANCE_CRITERIA.md](../testing/ACCEPTANCE_CRITERIA.md) | 产品功能验收建议及未执行状态，非 M1.1 工程测试。 |
| [docs/testing/M1.1_VERIFICATION.md](../testing/M1.1_VERIFICATION.md) | 初次实现时的测试、版本、警告与环境限制原始记录。 |
| [docs/testing/RELOCATION_VERIFICATION.md](../testing/RELOCATION_VERIFICATION.md) | 独立迁移、离线验证、清理与重试的原始记录。 |
| [package.json](../../package.json) | 全局 scripts、工具要求与根开发依赖。 |
| [packages/shared/package.json](../../packages/shared/package.json) | @eaa/shared 名称、公开 dist 入口与构建命令。 |
| [packages/shared/src/index.ts](../../packages/shared/src/index.ts) | AgentHealth、ApiHealth、SystemHealth 类型。 |
| [packages/shared/tsconfig.json](../../packages/shared/tsconfig.json) | 生成 JS 与 .d.ts 声明。 |
| [pnpm-lock.yaml](../../pnpm-lock.yaml) | 实际解析的 Node 依赖版本与完整性信息。 |
| [pnpm-workspace.yaml](../../pnpm-workspace.yaml) | 声明 JS/TS 工作区目录。 |
| [scripts/agent.mjs](../../scripts/agent.mjs) | 委托 uv 安装/测试，支持离线与解释器保护。 |
| [scripts/browser.mjs](../../scripts/browser.mjs) | 真实浏览器成功链路、画布与注入 503 的界面测试。 |
| [scripts/check-env.mjs](../../scripts/check-env.mjs) | 只读检查工具，缺失/版本不符时停止。 |
| [scripts/dev.mjs](../../scripts/dev.mjs) | 协调三个服务、检查就绪并处理关闭。 |
| [scripts/lib.mjs](../../scripts/lib.mjs) | 配置、路径、进程、Python 启动、就绪与清理公共函数。 |
| [scripts/smoke.mjs](../../scripts/smoke.mjs) | 构建产物与真实 Python 的健康及故障传播验证。 |
| [tsconfig.base.json](../../tsconfig.base.json) | 共用 TS 编译目标、严格检查与基础选项。 |

## 4. 不属于源码的本地目录

node_modules 是 Node 依赖，apps/agent/.venv 是隔离 Python 环境，.local 是缓存/日志/截图，dist 是生成产物。
这些不提交 Git。sources/ 如有资料按只读参考处理；M1.1 归档时为空，因此 Git 不保存该时点的空目录。
不要把 `.venv` 当虚拟机，也不把本机已有 Python 解释器视为旧项目资源。

## 5. 后续学习与编码协作

用户要求：需求梳理由助手继续主导，设计与实现阶段应帮助用户自己理解、判断和编写代码。
此为 M1.1 归档时记录的协作方式，不新增产品功能；“不打开 M1.2”是当时的阶段边界。

每个实际开发小步建议：

1. 先说明需求、输入输出、边界和失败行为，并联系用户熟悉的前端概念。
2. 讨论可选方案和代价，不把当前实现当成唯一标准。
3. 用户先尝试一小段实现，助手提供足够提示；用户明确要求代写时再承担相应代码。
4. 一起审查正确性、职责、命名、依赖和资源生命周期，用行为测试验证。
5. 记录必要决策与执行结果，再推进下一小步；不为教学目标无依据增加框架或抽象。

“漂亮”的检查标准：职责可解释、依赖显式、错误语义清楚、资源有清理、接口不过度暴露内部细节，
测试针对行为；拆分有真实变化依据，不能用文件数量或设计模式数量代替可维护性。
本次仅归档已经讨论的工程与学习结论，没有修改业务实现，也没有执行新的运行测试。

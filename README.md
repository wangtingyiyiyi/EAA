# Enterprise Analytics Agent

当前已交付 M1.1 工程骨架、M1.2 PostgreSQL/Prisma 数据库基线和 M1.3 Seed 数据；M1.3 已获 Main 批准 **Data Ready（22/22）**，但整个里程碑暂未认定关闭。当前里程碑状态以 [Roadmap](docs/ROADMAP.md) 为准。

M1.4 已提交销售分析基础模块；M1.4-02 的 Node Repository、`get_sales_metrics`、`analyze_sales_by_dimension` 及测试已由 Main 验收并提交（`da78e78`，Task DONE）。[设计](docs/architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)与[实施合同](docs/milestones/TC-M1.4-02-IMPLEMENT-01.md)保留历史冻结记录；完整提交、QA 证据及 R-02=A、AT-17/18 保留项见 [验收记录](docs/ROADMAP.md#m14-02-accepted)。M1.4 整体关闭仍待 Goal QA，产品端到端验收未完成。

- [Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md)：50 行商品、固定模拟人民币价格、稳定编码与仅用于 Seed 配置的销售单位；已按冻结字典完成初始化，见 M1.3 交付报告。
- [M1.3 精简交付清单 V1.0](docs/milestones/M1.3_DELIVERY_CHECKLIST.md)：22/22 项完成，E04 已获 Main 确认；REQ / ENG 复核后均 Deferred。
- [M1.3 执行说明](docs/development/M1.3_SEED.md) / [交付报告](docs/testing/M1.3_DELIVERY_REPORT.md)：正式 Seed、独立验证与统计诊断。
- [项目管理机制 V1.1](docs/engineering/PROJECT_MANAGEMENT.md)：Delivery Roadmap 与两个 Backlog 的维护和准入规则。
- [AI Collaboration Protocol V2](docs/engineering/AI_COLLABORATION_PROTOCOL.md)：当前协作与 QA 流程的唯一权威来源。
- [M1.2 V1.0归档](docs/milestones/M1.2_ARCHIVE.md)：当前阶段、设计差异、验证证据与约束边界。
- [数据库使用说明](docs/development/M1.2_DATABASE.md)：连接配置、迁移/检查、本机PostgreSQL启停。
- [M1.2实测记录](docs/testing/M1.2_VERIFICATION.md)：准确命令、结果与历史失败修正。
- [M1.1 V1.0归档](docs/milestones/M1.1_ARCHIVE.md)：工程骨架及健康链路的历史交付。

跨 Thread 工作请先阅读 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md)。产品范围见 PRD / MVP / ADR，有意延期工作见两个 Backlog，历史证据见 Milestone / Testing / Delivery / Retrospective；[文档索引](docs/README.md)提供完整导航。

## 目录

```text
apps/web         React + TypeScript + Vite + Ant Design + ECharts
apps/api         Node.js + TypeScript + Express + Prisma；prisma/ 为五表 Schema 和迁移
apps/agent       Python + FastAPI + Pydantic + pytest；DeepSeek 仅预留配置
packages/shared  TypeScript 健康接口与销售分析共享契约
scripts          安装、开发、数据库、Seed、健康链路与浏览器验证入口
```

## 本地安装

需要 Node.js >=22.12（本次使用 24.0.0）、pnpm 8.10.0、uv 和 Python 3.11。
系统自带 Python 3.9 不满足此项目要求。安装仅作用于项目依赖与 `.venv`，无需全局升级。
项目已迁移为独立 Git 工程；源码与文档均在本目录维护，无旧项目目录依赖。
以下命令均在项目根目录执行；已有 `.env` 请保留并自行补齐字段。

```sh
# 先只读检查本机版本，不安装或升级任何工具
node scripts/check-env.mjs
# 仅在尚无 .env 时复制
cp -n .env.example .env
# 已有项目缓存时，严格离线安装
pnpm install --frozen-lockfile --offline --package-import-method=copy
pnpm setup:agent:offline
pnpm db:generate
pnpm dev
```

`pnpm setup:agent:offline` 用 uv.lock 和已有本地缓存安装到 `apps/agent/.venv`，默认包含 pytest。
脚本禁止自动下载 Python，明确使用本机已安装的 3.11。若版本或缓存不满足要求，停止并先确认方案。
首次从 Git 克隆的项目不包含缓存：先检查环境；安装依赖及浏览器需联网时，先告知下载内容并得到确认，
再执行 `pnpm install --frozen-lockfile`、`pnpm setup:agent` 或浏览器下载命令。
不要为了运行本项目擅自升级全局 Node/npm/pnpm/Python/Git，不向系统 Python 安装项目包。
`pnpm dev` 先构建共享包，再同时启动三项服务；Ctrl+C 停止它们。
共享类型发生变化后重新启动开发命令以重建共享包。
根 `.env` 由启动脚本读取，显式设置的进程环境变量优先。单独执行应用命令不会自动载入根 `.env`。

默认地址：Web `http://127.0.0.1:5173`，Node `http://127.0.0.1:3001`，Python `http://127.0.0.1:8000`。
打开 Web 后点击“检查连接”，才会发送实际请求并展示健康状态和 ECharts 连线图。
端口占用会直接失败，不静默选择其他 Web 端口；修改端口时同步修改 `.env` 中 URL/代理字段。
默认只绑定本机地址。

## 环境变量与边界

完整列表见 [.env.example](.env.example)。

- `DATABASE_URL`：Node/Prisma 使用的应用库连接；健康启动不自动迁移或建库。
- `TEST_DATABASE_URL`：独立约束测试库，名称以 `_test` 结尾，由 `pnpm db:test` 使用。
- `AGENT_BASE_URL` / `AGENT_TIMEOUT_MS`：Node 访问 Python，超时默认 2000ms，包含响应体读取。
- `API_PROXY_TARGET`：Vite 服务端代理地址，浏览器请求同源 `/api`；没有数据库或模型凭据的 `VITE_*` 变量。
- `API_HOST/API_PORT`、`AGENT_HOST/AGENT_PORT`、`WEB_HOST/WEB_PORT`：本地服务监听设置。
- `DEEPSEEK_*`：仅预留，M1.1 不使用，无密钥也可运行。后续集成需显式设计 Python 配置传递。

仅运行M1.1健康链路不要求数据库；数据库命令需要可用PostgreSQL及正确连接。
本机项目专用实例使用127.0.0.1:55432，真实配置在私有.env；.env.example保留标准5432端口示例。
Schema、初始Migration与约束检查已经完成。数据库设计差异和后续责任见[M1.2实施说明](docs/development/M1.2_DATABASE.md)，不由健康检查触发迁移。

## 数据库检查

本机两库已应用初始迁移；以下命令均从根目录读取配置。新环境先按[数据库说明](docs/development/M1.2_DATABASE.md)准备应用库与隔离测试库。

```sh
pnpm db:validate
pnpm db:generate
pnpm db:status
pnpm db:check
pnpm db:test
```

迁移必须显式执行`pnpm db:deploy`并核对目标库；测试不会自动迁移或创建数据库。
40项检查在隔离测试库执行并回滚夹具；普通CHECK/FK不保证订单跨行合计与非空明细。
本机数据库程序、数据和密码在被忽略的.local/及.env，未来clone不自动带有这些资源。

## 检查与复现

```sh
pnpm build
pnpm typecheck
pnpm test:api
pnpm test:agent
pnpm test:smoke
```

`test:smoke` 使用构建产物、临时空闲端口和真实 Python 服务，验证 Web 页面、代理与健康链路，
再停止 Python 验证 503；结束后清理测试进程。先执行 build 和 setup:agent。
Node 单测覆盖成功、非 2xx、错误响应结构、无响应、响应体卡住；不依赖外部模型或数据库。

浏览器检查（已有缓存直接运行；若缺 Chromium，以下下载命令须先确认，缓存留在项目内）：

```sh
PLAYWRIGHT_BROWSERS_PATH="$PWD/.local/ms-playwright" pnpm exec playwright install chromium
# 在另一终端保持 pnpm dev 运行
pnpm test:browser
# 非默认 Web 地址可使用 WEB_URL=http://127.0.0.1:端口 pnpm test:browser
```

浏览器脚本验证真实按钮请求、成功状态、图表画布，并模拟 503 检查错误界面；
真实上游停止的失败传播由 `test:smoke` 单独验证。截图在 `.local/m1.1-browser.png`。

手动检查（`pnpm dev` 运行期间）：

```sh
curl --fail http://127.0.0.1:8000/health
curl --fail http://127.0.0.1:3001/api/health
curl --fail http://127.0.0.1:5173/api/health/system
```

Python 健康响应：`{"service":"agent","status":"ok"}`。
Node 自身存活响应：`{"service":"api","status":"ok"}`。
链路成功 200；Python 不可用/超时/响应不符则 503，`status` 为 `degraded`。
这些结果只证明 HTTP 服务健康，不能作为数据库、模型或产品功能就绪的证据。

## 资料与交付

`sources/` 保持只读；现有设计文档原文保留，索引与里程碑以追加实施记录方式更新。
本目录为独立工程，在迁移验证中初始化本地 Git；尚未配置远程仓库或推送。
迁移验证、环境约束与旧副本清理结果见 [迁移记录](docs/testing/RELOCATION_VERIFICATION.md)。
项目具备可克隆的源码、配置与锁文件；初始数据库迁移已在本机验证，生产部署与发布配置尚未实施。
`.env`、缓存、依赖、构建产物和本地日志都由 `.gitignore` 排除。
以下“工程文档阅读”和 M1.3 范围归档段落保留各自归档时点的历史语境，不代表当前里程碑状态；当前状态以本文顶部和 [Roadmap](docs/ROADMAP.md) 为准。


## 工程文档阅读

- [阶段归档](docs/milestones/M1.1_ARCHIVE.md)：交付、基线、证据与排除范围。
- [架构与技术栈](docs/architecture/ENGINEERING_ARCHITECTURE.md)：模块职责、请求链路和构建模型。
- [本地开发](docs/development/LOCAL_DEVELOPMENT.md)：环境、脚本、验证命令和交付方式。
- [M1.1 历史代码导读](docs/development/CODE_READING_GUIDE.md)：M1.1 归档时的文件职责快照、后端阅读路径和学习协作；不作为实时全仓清单维护。
- [ADR-003](docs/decisions/ADR-003-monorepo-engineering.md)：现有工程选择的理由与代价。

2026-11-12的M1.1归档与2026-11-11运行证据保持历史记录；2026-11-14完成M1.2实施验证并在用户验收后归档。
本次归档只更新文档并静态核对，不新增seed、业务分析工具或Agent。

## M1.3 范围归档（2026-11-16，历史记录）

该时点 M1.3 状态为范围已批准、设计已归档、实施未启动。保留冻结核心业务规则，本次只归档精简交付清单、管理机制与 REQ-001～007 / ENG-001～008。Deferred 不进入 M1.3；该次未修改 Schema、执行迁移或 Seed，未确认 Data Ready。

## M1.3 Data Ready 验收（2026-11-17）

Main 已接受独立验收并批准数据交付；[验收归档](docs/milestones/M1.3_ARCHIVE.md)与[九章复盘](docs/retrospectives/M1.3_RETROSPECTIVE.md)记录证据、保留风险和两个 Backlog 的检查结果。前文未启动等保留历史语境。当前正式数据不得重新生成或调整；本轮仅文档归档，正式关闭待 Main 核对，不启动后续开发。

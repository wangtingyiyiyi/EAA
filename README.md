# Enterprise Analytics Agent

当前已交付 M1.1 工程骨架、M1.2 PostgreSQL/Prisma 数据库基线和 M1.3 Seed 数据；M1.3 已获 Main 批准 **Data Ready（22/22）**，但整个里程碑暂未认定关闭。当前里程碑状态以 [Roadmap](docs/ROADMAP.md) 为准。

M1.4-02 两项 Node 销售工具已验收并提交（`da78e78`）；M1.4-03 内部销售 HTTP 入口、独立销售测试目录及 TypeScript 构建链修复也已由 Main 验收并提交（`74d5c4c`，Task DONE）。[M1.4-03 验收记录](docs/ROADMAP.md#m14-03-accepted)保存完整 commit 与 QA 证据：标准 API 和全项目类型检查均 PASS，R-02 已解决。[AT-17/18 正式库只读验收](docs/ROADMAP.md#m14-at17-at18-accepted)均已通过。[M1.4-02 冻结设计](docs/architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)与[历史实施合同](docs/milestones/TC-M1.4-02-IMPLEMENT-01.md)保留原时点记录。

真实 Agent S01-A 已获 Main 工程验收并提交（`fbdb336`，Task **DONE**）。独立 QA 的固定十月真实 E2E 通过 EV-01～18，详见[验收归档](docs/milestones/AGENT_S01_A_01_ACCEPTANCE.md)和[冻结实施规范 V1.0](docs/milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)。[M1.4 Goal QA](docs/ROADMAP.md#m14-goal-qa-closed)已通过，里程碑按销售分析主链路关闭。AC-08/09 剩余交互和语义追问见[独立 V1 收尾项](docs/ROADMAP.md#v1-interaction-closeout)。

**S01 Web 问答入口已验收。** Main 在页面提交固定十月问题，核对结果为已支付销售额 **¥2,483,540.00**、**369 笔订单**。工程提交 `e86458c` 已推送至 `origin/main`。同一 Run 的 Trace 和 Ledger V5 r57 扣账见[S01 Web 验收归档](docs/milestones/S01_WEB_ACCEPTANCE.md)。

**V1 四个必做场景已交付。** 包括 S01 销售查询、S02 同进度环比、S03 区域排名和 S05 华东季度分析。S05 工程提交 `25aa10b` 已推送至 `origin/main`。真实用例已验收两条分支，固定演示基准增长 **+7.27%** 并跳过拆解，隔离历史基准下降 **−15.63%** 并执行客户拆解。[V1 Web 交付与验收](docs/milestones/V1_WEB_ACCEPTANCE.md)

`/example` 收录 **52 道题**（9 道已支持、43 道待支持）。示例清单和应用滚动修复均已验收并推送至 `origin/main`（`93d8b6f`、`84d3d6a`）。待支持题作为未来能力参考。[Web 验收记录](docs/milestones/V1_WEB_ACCEPTANCE.md#v1-web-examples-and-scroll)

- [Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md)：50 行商品、固定模拟人民币价格、稳定编码与仅用于 Seed 配置的销售单位；已按冻结字典完成初始化，见 M1.3 交付报告。
- [M1.3 精简交付清单 V1.0](docs/milestones/M1.3_DELIVERY_CHECKLIST.md)：22/22 项完成，E04 已获 Main 确认；REQ / ENG 复核后均 Deferred。
- [M1.3 执行说明](docs/development/M1.3_SEED.md) / [交付报告](docs/testing/M1.3_DELIVERY_REPORT.md)：正式 Seed、独立验证与统计诊断。
- [项目管理机制 V1.1](docs/engineering/PROJECT_MANAGEMENT.md)：Delivery Roadmap 与两个 Backlog 的维护和准入规则。
- [AI 协作协议 V3](docs/engineering/AI_COLLABORATION_PROTOCOL.md)：当前协作与 QA 流程的唯一权威来源。
- [M1.2 V1.0归档](docs/milestones/M1.2_ARCHIVE.md)：当前阶段、设计差异、验证证据与约束边界。
- [数据库使用说明](docs/development/M1.2_DATABASE.md)：连接配置、迁移/检查、本机PostgreSQL启停。
- [M1.2实测记录](docs/testing/M1.2_VERIFICATION.md)：准确命令、结果与历史失败修正。
- [M1.1 V1.0归档](docs/milestones/M1.1_ARCHIVE.md)：工程骨架及健康链路的历史交付。

跨 Thread 工作请先阅读 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md)。产品范围见 PRD / MVP / ADR，有意延期工作见两个 Backlog，历史证据见 Milestone / Testing / Delivery / Retrospective；[文档索引](docs/README.md)提供完整导航。

## 目录

```text
apps/web         React + TypeScript + Vite + Ant Design + ECharts
apps/api         Node.js + TypeScript + Express + Prisma；tests/sales/ 为销售测试，prisma/ 为五表 Schema 和迁移
apps/agent       Python + FastAPI + Pydantic + pytest；受控 DeepSeek 销售问答
packages/shared  TypeScript 健康接口、销售分析和 Web 问答共享契约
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
Web 首页 `/` 为经营概览，`/chat` 为问答工作台。打开「服务诊断」（`/sys`）并点击「检查连接」，可查看健康状态和 ECharts 连线图，也可查看当前标签页最近一次停止点击。
真实问答通过服务端配置启用，并要求获批的运行分配。离线演示入口见 [Agent Web 问答说明](apps/agent/README.md#web-问答入口)。
端口占用会直接失败，不静默选择其他 Web 端口；修改端口时同步修改 `.env` 中 URL/代理字段。
默认只绑定本机地址。

## 环境变量与边界

完整列表见 [.env.example](.env.example)。

- `DATABASE_URL`：Node/Prisma 使用的应用库连接；健康启动不自动迁移或建库。
- `TEST_DATABASE_URL`：独立约束测试库，名称以 `_test` 结尾，由 `pnpm db:test` 使用。
- `AGENT_BASE_URL` / `AGENT_TIMEOUT_MS`：Node 访问 Python，超时默认 2000ms，包含响应体读取。
- `INTERNAL_TOOL_BEARER_TOKEN`：启用 Node 内部销售入口的服务端凭据，至少 32 字节；留空时入口保持关闭，不匿名降级。
- `INTERNAL_TOOL_HTTP_TIMEOUT_MS`：内部销售 HTTP 响应期限，默认 12000ms；允许 11000～30000ms。
- `API_PROXY_TARGET`：Vite 服务端代理地址，浏览器请求同源 `/api`；没有数据库或模型凭据的 `VITE_*` 变量。
- `API_HOST/API_PORT`、`AGENT_HOST/AGENT_PORT`、`WEB_HOST/WEB_PORT`：本地服务监听设置。
- `DEEPSEEK_*` 由 Python Agent 使用。M1.1 健康检查可在无模型凭据时运行。
- `AGENT_WEB_RUN_TOKEN` 与 `ANALYSIS_WEB_ORIGIN` 由服务端读取，用于启用 Web 问答与限制来源。变量示例见 [.env.example](.env.example)。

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

标准 API build/typecheck 会先构建 `@eaa/shared` 声明，避免编辑器或编译器读取陈旧 `dist`。
销售业务源码位于 `apps/api/src/sales`，对应测试独立位于 `apps/api/tests/sales`；生产编译不包含测试源码，
`tsconfig.check.json` 仍会同时检查生产代码与测试。若 VSCode 在执行检查前已打开旧声明，运行
`pnpm typecheck` 后重新载入 TypeScript 工程即可读取已更新声明。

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

V1 离线回归可直接运行：

```sh
pnpm verify:v1:offline
```

复用已安装的项目依赖和 Chromium，在临时源码副本、独立端口和临时账本上运行日常问答、主动停止、刷新恢复和经营概览四组 Mock 验证。命令输出 `.local/v1-offline/run-*/summary.json` 的实际路径，摘要包含 Git commit、受测源码指纹、已验证用例和每组证据位置。报告仅保存预定义的断言结果和失败类别。任一组失败时命令返回非零状态，其余验证继续运行。现有日常问答服务可保持运行。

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

## Agent 内部销售调用

Node 仅在 loopback 地址提供一个内部业务入口：

- `POST http://127.0.0.1:3001/internal/tools/get_sales_metrics`
- `Content-Type: application/json`
- `Authorization: Bearer <INTERNAL_TOOL_BEARER_TOKEN>`
- Body 严格采用既有 `SalesQuery`；不接受工具名、SQL、表名、可信版本或权限字段。

固定 2026 年 10 月 S01 请求示例：

```json
{
  "scope": {},
  "currentPeriod": {
    "start": "2026-10-01T00:00:00+08:00",
    "endExclusive": "2026-11-01T00:00:00+08:00"
  }
}
```

成功时 HTTP 200，响应沿用 `SalesMetricsResult`。固定 S01 的完整脱敏示例：

```json
{
  "status": "ok",
  "tool": "get_sales_metrics",
  "context": {
    "analysisId": "<opaque-analysis-id>",
    "analysisAsOf": "2026-11-15T12:00:00.000Z",
    "datasetVersion": "m1.3-sales-data-v1",
    "metricDefinitionVersion": "m1.4-sales-metrics-v1",
    "calculationVersion": "m1.4-02-sales-tools-v1",
    "timezone": "Asia/Shanghai",
    "currency": "CNY",
    "metric": "paid_sales_amount",
    "scope": {},
    "comparisonMode": "single",
    "comparisonBasis": null,
    "currentPeriod": {
      "start": "2026-09-30T16:00:00.000Z",
      "endExclusive": "2026-10-31T16:00:00.000Z"
    },
    "baselinePeriod": null,
    "baselineTruncated": false,
    "coverageStatus": "complete"
  },
  "current": {
    "salesAmount": "2483540.00",
    "orderCount": "369",
    "averageOrderValue": "6730.46"
  },
  "baseline": null,
  "change": null,
  "matching": {
    "current": "has_orders",
    "baseline": null
  },
  "warnings": []
}
```

当前已接受数据的独立预期为 `salesAmount="2483540.00"`、`orderCount="369"`、
`averageOrderValue="6730.46"`、货币 CNY；实际值仍须由获准的真实 HTTP smoke 验证。
业务输入错误返回原 `SalesToolError`：参数/范围/期间/coverage insufficient 为 400，`FORBIDDEN` 为 403，
`COVERAGE_UNKNOWN`、`RECONCILIATION_FAILED`、`DATA_SOURCE_UNAVAILABLE` 为 503，`QUERY_TIMEOUT` 为 504。
缺失或错误 Bearer Token 返回固定 401；未配置入口返回固定 503；无效 JSON/Content-Type 使用固定 HTTP 安全错误体。

业务错误仍是共享契约中的完整 `SalesToolError`，例如 HTTP 400：

```json
{
  "status": "error",
  "tool": "get_sales_metrics",
  "code": "INVALID_ARGUMENT",
  "message": "Invalid sales analysis argument.",
  "analysisId": "<opaque-analysis-id>",
  "retryable": false
}
```

鉴权、媒体类型、JSON 解析、请求体大小、入口未配置和 HTTP 期限属于传输层错误；它们使用固定安全错误体，
不冒充 `SalesToolError`，因此没有 `tool`、`analysisId` 或 `retryable` 字段。例如缺失或错误 Token 的 HTTP 401：

```json
{
  "status": "error",
  "code": "UNAUTHORIZED",
  "message": "Unauthorized."
}
```

HTTP 期限耗尽时同样返回传输层错误体，状态为 504、`code` 为 `GATEWAY_TIMEOUT`。

服务端固定注入 `analysisAsOf=2026-11-15T20:00:00+08:00`、已验收 coverage、时区及三项版本，
请求方不能覆盖。已通过鉴权且声明 JSON 的请求，从请求体读取开始即受默认 12 秒 HTTP 绝对期限约束；
Node 的请求读取期限使用同一配置。Repository 继续使用已验收的 5 秒 statement timeout、
10 秒事务期限和 2 秒 maxWait。HTTP 超时不声明即时取消数据库查询；底层事务仍受独立期限约束。
进程收到 SIGINT/SIGTERM 后会协调尚未完成的监听，再停止服务并只释放一次 Prisma Client；监听失败也会释放资源。
当前未开放 `analyze_sales_by_dimension`，
该 HTTP smoke 也不代表真实 LLM Tool Calling 已完成。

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

# Python Agent · 销售分析与会话

Web 问答支持的场景按运行模式区分。日常问答见下文，实际路由见 [FastAPI 入口](app/main.py)，工具边界见 [Node Gateway](../api/src/sales/gateway.ts)。

## S01 固定月份查询

本包保留原 FastAPI `/health`，并实现冻结规范中的 Native Python 两轮销售分析链路。
模型只能提出 `get_sales_metrics(currentPeriod)`；Python 固定补 `scope={}`，通过 loopback Node
Gateway 获取完整只读 DTO，再用同一个 `tool_call_id` 回灌模型。Python 不持有数据库凭据、
不生成 SQL，也不把 token、Ledger 路径或独立 Golden Case放进模型消息。

## 本地命令

- `pnpm test:agent`：默认仅本地 Unit/Contract/Mock/进程测试；结构上不发真实模型、Gateway 或数据库请求。
- `pnpm agent -- doctor --format json`：只读配置、Ledger 与权限检查，明确显示 connectivity `NOT CHECKED`。
- `pnpm agent -- budget --format json`：只读预算摘要，不初始化、重置或恢复额度。
- `pnpm agent -- hello-llm`、`hello-tool-calling`、`run`：均经过同一 Supervisor/Ledger/Trace/Worker 受控路径。后续真实外部调用须经 Main 单独授权并核对正式分配余额。

CLI 不提供 Ledger 路径、allocation、身份、Repair、强制工具或跳过校验参数。完整 Trace 始终写外部受限目录；`--trace` 只控制终端展示。

## 可信配置与隔离

变量名和非敏感示例见根 `.env.example`。启动脚本使用角色允许列表：Node 可得数据库和 Gateway
配置但不得得模型凭据；Agent 可得模型、Gateway 与运行控制配置但不得得数据库凭据；Web
不得得三类凭据。Gateway 客户端固定 route、禁重定向、禁自动重试并设置 `trust_env=False`。

正式 Ledger 与 Trace 位于 Main 指定的工作区外绝对路径。普通命令不会创建正式 Ledger；缺失、
损坏、身份不符、锁等待或持久化失败均 Fail Closed。已消费尝试不退款，崩溃后归属不明的
reservation 转为 uncertain，不自动恢复。

## 当前验证边界

[S01-A 冻结规范 V1.0](../../docs/milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)是唯一实现契约。
阶段 A 的验证使用本地假配置与 Mock。后续阶段完成正式 Ledger 初始化、真实供应商与 Gateway 调用及独立 QA。见 [AGENT-S01-A-01 最终验收](../../docs/milestones/AGENT_S01_A_01_ACCEPTANCE.md)，Task **DONE**，工程提交 `fbdb336`，EV-01～18 全部 PASS。该次工程验收的正式 Ledger 为 V3 r39，可用余额为 0M/0T。[AT-17/18 正式库只读验收](../../docs/ROADMAP.md#m14-at17-at18-accepted)已于 2026-12-03 通过。

独立 Golden Case 只在 `evaluation/` 下供验收核对，生产 Runtime、Prompt 和 Tool Schema 均不加载预期结果。

正式首次 Ledger 初始化必须由 Main 审查独立方案后执行；不得通过 CLI 初始化、覆盖或扩额。

## Web 问答入口

单次问答入口 `/chat` 通过同源 `POST /api/analysis` 提交 `{ "question": "…" }`。Node 将请求转给受服务端专用令牌保护的 Python 内部入口，CLI 和 Web 共用受控执行。成功结果包含同一 Run 的回答、证据和执行摘要。角色启动配置见根 `.env.example`。生产问答入口通过受信的服务端配置显式启用，并要求已授权的运行分配。

Main 已验收固定十月真实浏览器查询，代码已推送至 `origin/main`（`e86458c`）。本次验收后正式 Ledger 为 **V5 r57**，该单次分配余额为 **0M/0T**。页面结果与证据见[S01 Web 验收归档](../../docs/milestones/S01_WEB_ACCEPTANCE.md)。

在仓库根目录运行 `node scripts/demo-web-analysis.mjs`，打开 `http://127.0.0.1:5174/chat`。离线演示使用模拟模型、模拟 Gateway 和每次查询独立的临时账本。页面显示「离线演示」及演示数据基准 **2026-11-15 20:00 北京时间**。可依次试问「本月销售额是多少？」「上月有多少订单？」或输入一个明确的年月。用 Ctrl+C 结束演示。

S01-B 固定「本月」用例已通过真实 Web 验收并提交（`073beb5`）。该次分配扣账 **2M/1T**，正式 Ledger 为 **V6 r66**，本次分配余额为 **0M/0T**。[S01-B 验收证据](../../docs/milestones/S01_WEB_ACCEPTANCE.md#s01-b-web-accepted)

`node scripts/demo-web-analysis.mjs --verify` 使用已有 Playwright Chromium，通过本机浏览器、Node 和 Python 验证相对月份、固定月份、覆盖与澄清提示、零值、重复提交、预算与权限，以及失败和超时。服务间通信限于本机，Worker 禁止网络外联。

## V1 销售演示

在仓库根目录执行 `node scripts/demo-web-analysis.mjs --v1`，打开 `http://127.0.0.1:5174/chat`。在同一个本机销售总监演示会话中，依次发送「这个月卖了多少？」和「本月销售额比上月增长多少？」。右侧显示指标、两侧比较窗口及来自已校验金额的柱状图。临时 Ledger 的模拟上限是 **4M/2T**，两个成功 Run 后额度用完。用 Ctrl+C 停止演示，重新启动可取得新的临时 Ledger。

`node scripts/demo-web-analysis.mjs --verify-v1` 验证同一会话的两项查询、两条 Run 证据、图表、权限和第三次请求拒绝。真实 V1 演示须另行批准独立 Ledger 和预算，历史固定验收分配继续保留。启用时由 Node 侧配置 `ANALYSIS_V1_DEMO`，Web 侧配置 `VITE_ANALYSIS_V1_DEMO`，Agent 侧配置分配 `web_v1_demo` 及对应的独立账本。

## V1 日常问答

在仓库根目录运行 `node scripts/demo-web-analysis.mjs --daily`，打开 `http://127.0.0.1:5174/chat`。演示使用模拟模型、模拟销售数据及独立的临时 **6M/3T** Ledger。可以连续提交 S01、S02，再重问 S01。刷新会恢复当前对话、运行状态和分析结果。额度不足时仍可查看已有结果。用 Ctrl+C 结束临时演示。

`node scripts/demo-web-analysis.mjs --verify-daily` 验证浏览器刷新、重复递交、续问、耗尽、两种入口的隔离及各 Run 的扣账。日常真实启用需另行授权，配置 `ANALYSIS_V1_DAILY=1`、`VITE_ANALYSIS_V1_DAILY=1` 和独立的 `web_v1_daily` 账本。日常会话存放在该账本对应的受限任务目录。一次性真实验收继续使用原来的专用启动门禁和账本。

`/` 为经营概览，`/chat` 为问答入口。日常问答会进入当前对话的固定地址 `/chat/:conversationId`。「新建对话」打开空白欢迎页，原地址仍可只读回看。分析运行中或停止尚未确认时，请先等待完成或安全停止。用 `node scripts/demo-web-analysis.mjs --verify-conversations` 离线验证新建、刷新、旧对话只读和账本保留。

日常服务在 `127.0.0.1` 运行时，可用 `EAA_DEMO_WEB_HOST=::1 node scripts/demo-web-analysis.mjs --daily` 从 `http://[::1]:5174/chat` 打开离线演示，避免浏览器在两个环境间覆盖会话 Cookie。

日常问答在对话中按 Run 显示已落盘的执行阶段。点击「停止分析」后，Node 通过原会话鉴权将停止请求转给 Agent，Supervisor 停止后续准入并回收本地 Worker。已消费额度保留，可确认从未准入的未消费预留会释放。刷新可恢复已保存的终态。用 `node scripts/demo-web-analysis.mjs --verify-live` 在临时账本中验证运行阶段、主动停止、刷新与扣账。

运行 `node scripts/demo-web-analysis.mjs --verify-examples` 可逐题验证 `/example` 中已支持的 9 道题，浏览器通过日常问答入口使用 Mock 和临时 Ledger。其余 43 道题标为待支持，供未来能力规划参考。[Web 验收记录](../../docs/milestones/V1_WEB_ACCEPTANCE.md#v1-web-examples-and-scroll)

## S03 区域销售排名

在仓库根目录运行 `node scripts/demo-web-analysis.mjs --s03`，输入「本月哪个区域销售额最低？」。离线页面使用模拟模型和订单数据，区域排名由现有 Node 工具计算。演示刻意包含两个零销售、并列最低的区域。其五区金额是测试数据。使用 `--verify-s03` 可验证完整排名、并列最低、全部为零、无区域、会话恢复及同一工作台的 S01/S02 回归。

S03 已通过真实 Web 验收，工程提交 `4bc44cf` 已推送至 `origin/main`。完整五区排名与独立预期一致，独立账本实扣 **2M/1T**。[S03 验收证据](../../docs/milestones/V1_WEB_ACCEPTANCE.md#s03-web-evidence)

日常问答默认启用 S03，使用该会话已有的独立账本和额度。问答欢迎页推荐与 `/example` 在日常模式下同步展示此题。需要隔离区域排名的运行可显式设定 `ANALYSIS_S03=0` 和 `VITE_ANALYSIS_S03=0`。固定题目的单次真实验收沿用各自的入口和账本。

## S05 华东季度销售下降分析

在日常问答提交「分析华东地区本季度销售额下降的原因」。Node 按固定演示基准（北京时间 2026-11-15 20:00）解析本季度与上季度同进度窗口，并通过区域编码解析华东。两侧区间的开始时刻计入，结束时刻排除。

Agent 先查比较结果。增长、持平或两期均无已支付订单时，直接说明数据并结束。确认下降后，客单价相对变化比订单数弱时查商品，其余查客户，包括本期无订单的情形。两工具结果须匹配区域、范围和金额，页面显示最多五项负向金额贡献及两次分析编号。贡献用于定位变化，实际原因需业务核实。

`node scripts/demo-web-analysis.mjs --s05` 使用模拟模型、Node 工具夹具和临时 Ledger。默认使用归档中的增长金额作模拟输入。设置 `EAA_S05_DEMO_CASE=product` 或 `customer` 可演示合成下降案例。`--verify-s05` 回归两个拆解分支、增长、持平、无订单、工具失败、会话恢复及 S01–S03。

日常问答默认启用 S05，使用现有日常问答账本。隔离季度分析时，在 Node、Agent 与 Web 分别设置 `ANALYSIS_S05=0` 和 `VITE_ANALYSIS_S05=0`。固定验收继续使用独立账本。成功的增长、持平或无订单分支用 **2M/1T**，下降分支最多 **3M/2T**。续查前 Agent 检查余额并预留后续模型调用，已执行阶段按实际次数计入。

S05 已通过真实 Web 验收，`25aa10b` 已推送至 `origin/main`。真实页面显示华东本季度 **¥987,110.00**、上季度同期 **¥920,195.00**、增长 **+7.27%**，跳过拆解。同一 Run 对应独立 Ledger **r7**，实扣 **2M/1T**。[S05 增长纠偏验收](../../docs/milestones/V1_WEB_ACCEPTANCE.md#s05-web-accepted)

S05 真实下降分支也已通过验收。隔离历史基准为北京时间 **2026-02-15 20:00**，真实销售额 **¥849,143.00** 对 **¥1,006,444.00**，下降 **−15.63%**。同一 Run 完成季度比较和客户拆解，独立 Ledger **r12** 实扣 **3M/2T**。商品拆解已有离线验证。[真实下降分支验收](../../docs/milestones/V1_WEB_ACCEPTANCE.md#s05-real-decline-accepted)

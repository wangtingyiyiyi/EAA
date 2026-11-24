# 真实 Agent S01 实施任务书 Draft

更新日期：2026-11-24（Asia/Shanghai）。版本：**V0.2 Draft**。状态：**WAITING FOR MAIN AUTHORIZATION / NOT AUTHORIZED**。

本草案基于 Agent Engineer 的 V0.1 只读准备稿更新。M1.4-03 已由 Main 验收并提交；下一目标是跑通真实 Agent S01。Main 当前仅授权项目文档和任务书更新，明确暂不开始实施。

## 1 基线与已确认事项

| 项目 | 已确认事实 |
| --- | --- |
| 真实仓库 | `/Users/tingyi/Documents/workSpace/tingyi/enterprise-analytics-agent`，`main` |
| Node 网关基线 | `74d5c4ca10c0531243af589d7bddb77f86b7ba62`（`74d5c4c`） |
| M1.4-03 状态 | Main 已验收并提交，Task DONE；[验收记录](../ROADMAP.md#m14-03-accepted) |
| 最新独立 QA | 目录与 TS 修订 PASS，API 63/63；QA-01～04 继续关闭 |
| R-02 | 已解决，标准 API 和全项目类型检查 PASS；历史冻结记录保留 |
| AT-17/18 | NOT VERIFIED；不扩为本切片的前置建设任务 |
| 固定验证月份 | Main 已确认 2026 年 10 月，无须再次确认 |
| 当前 Agent | 仅健康骨架；模型编排、业务 CLI 和 Node 工具客户端尚未实施 |

正式 Task ID 及实施授权由 Main 确定，本草案不自动分配新里程碑。建议原 Agent Engineer 为获准后的唯一活动写者，原 QA Engineer 独立 Engineering QA，Main 负责 Goal QA、最终验收及 Git 提交决策。

## 2 目标与最小范围

用户提出中文问题，真实模型自动生成 `get_sales_metrics` 调用；Python 校验参数后请求 Node 固定 HTTP 入口，将真实结果以匹配调用 ID 的 ToolMessage 回传，再由同一模型生成中文回答。

首个输入固定为：**2026年10月的销售额是多少，有多少订单？**

实施范围为 CLI 单问题入口、真实模型适配、单工具 Schema、固定 HTTP 客户端、两节点有限执行图、严格契约、必要配置和测试。单次最多两次模型调用、一次工具执行。

Web/SSE、新分析 HTTP 路由、第二个工具、通用 SQL、记忆与持久化、多 Agent、用户权限平台、新指标及底层全面重构均不进入本切片。

## 3 Node 接口与可信边界

```text
POST http://127.0.0.1:3001/internal/tools/get_sales_metrics
Content-Type: application/json
Authorization: Bearer <INTERNAL_TOOL_BEARER_TOKEN>
```

网关只监听 loopback，token 至少 32 字节，请求体上限 16KB。默认 HTTP 期限 12 秒，覆盖已鉴权 JSON 请求体读取及后续业务；数据库语句/事务/maxWait 分别保持 5/10/2 秒，HTTP 超时不承诺即时取消数据库查询。

请求与响应以已提交 [README 完整示例](../../README.md#agent-内部销售调用)和 [共享 DTO](../../packages/shared/src/sales.ts) 为准：200 为 SalesMetricsResult；业务错误沿用 SalesToolError（400/403/503/504）；HTTP 层还存在 401/413/415、入口未配置等安全错误体。Python 必须区分业务错误与 HTTP 层错误。

模型参数仅为 SalesQuery：scope、currentPeriod、可选 baselinePeriod；顶层及嵌套多余字段拒绝。固定 S01 的 scope={}，currentPeriod 为 `[2026-10-01T00:00:00+08:00, 2026-11-01T00:00:00+08:00)`，不发送 baselinePeriod。金额、计数和 ID 保持字符串，不经 float。

身份、权限、analysisId、数据覆盖、版本和参考时间均由 Node 注入，不进入 Tool Schema。基线可信口径为：

```text
analysisAsOf = 2026-11-15T20:00:00+08:00
             = 2026-11-15T12:00:00.000Z
coverage = [2024-11-01T00:00:00+08:00, 2026-11-15T20:00:00+08:00)
datasetVersion = m1.3-sales-data-v1
metricDefinitionVersion = m1.4-sales-metrics-v1
calculationVersion = m1.4-02-sales-tools-v1
timezone = Asia/Shanghai
authorizedScope = all_regions
```

Python 不接收数据库凭据、不直连数据库、不生成 SQL。未来实施授权须明确覆盖经 Node 固定工具进行本次 S01 的有限只读验证；不自动继承其他 Task 的数据库权限，不执行 DML、夹具、db:test、迁移、generate、Seed、reset 或数据修复。

## 4 模型与依赖方案

候选方案为 DeepSeek 非思考模式、LangGraph Graph API、ChatDeepSeek 适配、langchain-core 消息契约和 httpx.AsyncClient。真实验收使用工具自动选择；参数由 Pydantic 与 Node 双重校验。

候选直接运行依赖为 `httpx`、`langgraph`、`langchain-core`、`langchain-deepseek`，保留现有 FastAPI/Pydantic/Uvicorn。只新增直接使用的依赖及锁定所需的间接依赖，不额外引入通用 SDK 或外部 tracing。精确版本在获得安装授权后解析并锁定，不猜测版本。

当前只读准备已确认 httpx 仅列为 dev 依赖，其他候选依赖尚未接入。未来获准后先查本机缓存；缓存缺失时，按 Main 明确选择的下载策略执行。无论是否允许下载依赖，都复用现有 Python、隔离环境和本机工具，禁止自动下载解释器或全局安装。

## 5 配置与执行控制

当前 agentEnv() 不会自动把根 `.env` 的模型配置传给 Python。实施时需通过明确允许列表传递下列设置，并继续剔除 DATABASE_URL、TEST_DATABASE_URL：

```text
DEEPSEEK_API_KEY
DEEPSEEK_BASE_URL
DEEPSEEK_MODEL
INTERNAL_TOOL_BASE_URL
INTERNAL_TOOL_BEARER_TOKEN
AGENT_MODEL_TIMEOUT_MS
AGENT_TOOL_TIMEOUT_MS
AGENT_RUN_TIMEOUT_MS
```

密钥与 token 不进入 Tool Schema、模型 messages、CLI 正常输出、异常文本或验收日志；网关客户端限制为 loopback HTTP，固定业务路径，不跟随重定向，不自动重试。

执行图为 model → tool → model。第一轮只接受一个合法 get_sales_metrics 调用，拒绝未知工具、多工具、缺少调用 ID 和额外字段。ToolMessage 与真实 tool_call_id 一致；第二轮关闭工具能力。第一轮没有工具调用或没有成功工具结果时，固定 S01 不能判为成功；模型答案与工具事实冲突时安全失败。客户端随 CLI 退出释放。

建议期限：模型每次 20 秒、工具整体 14 秒、单次 Run 60 秒，模型/工具上限分别为 2/1，自动重试为 0。工具整体期限包含连接及响应读取，并与 HTTPX 各阶段期限协调；若部署改变 Node 的 12 秒期限，实施时须协调客户端余量。

无匹配 PAID 订单可报告 0.00；覆盖不足/未知、鉴权或配置故障、工具失败和超时均不得写成零销售额或编造数值。

## 6 固定 S01 验收与证据

独立预期来自已验收 [M1.3 诊断](../testing/M1.3_DIAGNOSTICS.json)的 monthly["2026-10"]：369 单、248354000 分，即 **2483540.00 CNY**；可选核对 AOV **6730.46**。预期仅用于验收比较，不得进入提示词、工具描述、硬编码答案或运行时修正规则。

真实验收必须保留脱敏证据：中文问题、实际提供方/模型 ID/模式、auto 工具选择、真实工具名/参数/调用 ID、Python 固定 HTTP 摘要、Node 真实 DTO 及 context、同 ID ToolMessage、第二次真实模型响应、最终期间/金额/币种/订单数、调用次数和耗时。强制工具调用可辅助诊断，Mock 只作为工程测试，均不能替代自动选择的真实验收。

工程检查覆盖配置允许列表、契约与字符串精度、HTTP 成功/两类错误/超时、安全输出、单工具与调用预算、同 ID 回传、停止及资源释放；现有健康测试须无回归。Agent Engineer 交付后停写，原 QA Engineer 独立检查，Main 完成 S01 Goal QA 与提交决定。S01 完成不自动关闭 M1.4。

## 7 候选文件白名单

以下为建议的 16 个具体文件；实施授权时由 Main 一次确认。少改不必要文件，超出范围先报告。本任务书的本轮文档落盘不属于未来 Agent 实施代码范围。

| 已有文件 | 必要变化 |
| --- | --- |
| `apps/agent/pyproject.toml` | 最小运行依赖，httpx 调整为运行依赖 |
| `apps/agent/uv.lock` | 批准依赖及必要间接依赖的锁定结果 |
| `scripts/lib.mjs` | 模型/网关配置允许列表，继续剔除数据库变量 |
| `scripts/agent.mjs` | CLI 安全启动模式 |
| `package.json` | 一个 S01 CLI 启动脚本 |
| `.env.example` | 非敏感配置示例，凭据留空 |
| `apps/agent/README.md` | 启动、配置、期限、错误及证据说明 |

| 新增文件 | 责任 |
| --- | --- |
| `apps/agent/app/config.py` | 配置校验 |
| `apps/agent/app/contracts.py` | SalesQuery、成功/业务错误/HTTP 错误契约 |
| `apps/agent/app/sales_client.py` | 固定 Node HTTP 客户端 |
| `apps/agent/app/graph.py` | 两节点图、预算、回传及停止 |
| `apps/agent/app/cli.py` | 单问题 CLI 与安全输出 |
| `apps/agent/tests/test_config.py` | 配置与凭据边界 |
| `apps/agent/tests/test_sales_client.py` | HTTP、错误、期限及精度 |
| `apps/agent/tests/test_graph.py` | 工具选择、ID、预算与停止 |
| `apps/agent/tests/test_cli.py` | CLI 成功及失败行为 |

现有 app/main.py 默认保持健康服务职责；不修改 Node 网关、Shared DTO、数据库代码、Web 业务或其他锁文件。

## 8 Main 待确认事项

以下均为待决定建议，**尚未批准**。当前不得安装、启动或调用模型。

| 决策 | 建议值 | Main 仍需确认 |
| --- | --- | --- |
| 模型 | DeepSeek，非思考，工具自动选择 | 提供方、准确模型 ID、服务地址与模式；现有示例模型值不能代替确认 |
| 依赖下载 | 优先缓存 | 缺失即停止，或允许下载上述四项及必要间接依赖；不包含工具/解释器升级 |
| 调用预算 | 最多 3 次真实 Run；每次模型≤2、工具≤1；零自动重试 | 是否接受合计最多 6 次模型请求/3 次工具执行；预算统一覆盖 Agent 自测、辅助诊断及 QA 复核，失败/超时也计数；可另定金额/token 上限，不预设费用 |

同时一次确认 CLI 单工具范围、16 个候选文件、原 Agent Engineer 唯一写者、原 QA 独立检查和期限建议。脱敏证据建议保留在 Agent/QA 聊天；若要求入库，须明确另一个路径。

## 9 授权与交接

M1.4-03 的验收和提交前置条件已完成；本草案不再把网关修复或 R-02 列为等待项。Main 确认上述决策并明确授权后，唯一写者才可开始 Agent 实施。当前仅文档维护，不读取真实密钥、不安装依赖、不启动服务、不连接数据库、不发起模型调用或产生费用。

获准后的交付报告应记录批准目标与文件范围、真实仓库/分支/完整 HEAD、Git 状态及内容哈希、依赖来源、实际检查、真实模型/工具调用次数和脱敏证据、失败安全、未运行与保留项；完成后停止写入。Git 提交仍需 Main 对该 Task 的明确指令。

## 10 版本与来源

- V0.1：原 Agent Engineer 只读准备稿，保存在聊天 `01a20c50-f747-7662-9851-7f5e17d11e77`。
- V0.2（2026-11-24）：按 Main 指令更新至已验收提交 `74d5c4c`，记录 R-02 已解决、AT-17/18 保留，收敛模型/下载/预算待确认事项；保持 NOT AUTHORIZED。
- 项目协作以 [V2 协议](../engineering/AI_COLLABORATION_PROTOCOL.md)为准；当前工程证据见 [M1.4-03 验收记录](../ROADMAP.md#m14-03-accepted)。

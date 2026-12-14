# EAA 文档索引

从当前问题选读。工程状态以代码、迁移和对应版本的验证结果为准。设计说明记录约束，历史交付说明只证明特定版本、环境和场景。

## 常用入口

| 问题 | 首选资料 |
|---|---|
| 如何启动和验证 | [根 README](../README.md) · [Python Agent](../apps/agent/README.md) · [Prisma](../apps/api/prisma/README.md) |
| 用户、范围与交互 | [PRD](product/PRD.md) · [V1 MVP](product/MVP_SCOPE.md) · [UI/UX](product/UI_UX_DESIGN.md) |
| 交付和验收 | [Roadmap](ROADMAP.md#当前状态) · [验收标准](testing/ACCEPTANCE_CRITERIA.md) · [V1 验收与证据边界](milestones/V1_WEB_ACCEPTANCE.md#v1-mvp-closed) |
| 需求与工程待办 | [准入规则](engineering/PROJECT_MANAGEMENT.md) · [Product Backlog](product/PRODUCT_BACKLOG.md) · [Engineering Backlog](engineering/ENGINEERING_BACKLOG.md) |
| 协作与交付 | [开发约定](../AGENTS.md) · [协作协议](engineering/AI_COLLABORATION_PROTOCOL.md) · [Git 工作流](engineering/GIT_WORKFLOW.md) · [复盘规范](engineering/RETROSPECTIVE_STANDARD.md) · [模板](retrospectives/RETROSPECTIVE_TEMPLATE.md) |
| 技术选择 | [V1 范围](decisions/ADR-001-v1-scope.md) · [数据库](decisions/ADR-002-database-design.md) · [单仓库与双后端](decisions/ADR-003-monorepo-engineering.md) |

## 从业务行为定位代码

- [Web](../apps/web/src/App.tsx) 提供经营概览、问答与诊断。[日常会话](../apps/web/src/useDailyConversation.ts)管理页面与请求状态。
- [Node](../apps/api/src/app.ts) 注册 Web 入口。经营概览使用[只读查询](../apps/api/src/sales/overview.ts)。问答由 [Python](../apps/agent/app/main.py) 处理，[会话逻辑](../apps/agent/app/conversation.py)判定是否可以继承上一轮指标。
- Python 经 [Gateway](../apps/api/src/sales/gateway.ts) 使用受控销售工具。[Repository](../apps/api/src/sales/repository.ts) 负责数据库访问。查指标时同时核对[业务口径](architecture/BUSINESS_DATA_MODEL.md)、[期间计算](../apps/api/src/sales/periods.ts)和[工具设计](architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)。
- “那上月呢？”对应[完整上月](milestones/V1_WEB_ACCEPTANCE.md#ac-p02-accepted)，环比对应[上月同期](milestones/V1_WEB_ACCEPTANCE.md#s02-web-evidence)。前者涉及[追问测试](../apps/agent/tests/test_conversation.py)，不能直接复用后者的时间窗口。

## 专项设计与复现

- 数据库：[设计](architecture/DATABASE_DESIGN.md) · [ER 图](architecture/ER_DIAGRAM.md) · [查询与索引](architecture/QUERY_AND_INDEX_DESIGN.md) · [实施差异](development/M1.2_DATABASE.md)
- 数据生成：[冻结方案](architecture/M1.3_SEED_DESIGN.md) · [执行说明](development/M1.3_SEED.md) · [商品字典](architecture/PRODUCT_DICTIONARY_V2.md) · [校验](testing/M1.3_VALIDATION.json) · [诊断](testing/M1.3_DIAGNOSTICS.json)。商品字典及诊断文件被测试读取，调整路径或结构前检查引用。
- Agent：[S01-A 契约](milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)记录首阶段的工具、Evidence、预算与超时约束。后续能力按实际代码及对应验收判断。

## 历史资料

以下按原时点查证，旧授权和待办不自动生效。变更只更新受影响的权威记录，版本历史由 Git 保存。

- M1.1 [归档](milestones/M1.1_ARCHIVE.md) · [健康链路架构](architecture/ENGINEERING_ARCHITECTURE.md) · [本地开发快照](development/LOCAL_DEVELOPMENT.md) · [代码导读](development/CODE_READING_GUIDE.md) · [工程验证](testing/M1.1_VERIFICATION.md) · [目录迁移](testing/RELOCATION_VERIFICATION.md) · [复盘](retrospectives/M1.1_RETROSPECTIVE.md)
- M1.2 [归档](milestones/M1.2_ARCHIVE.md) · [实测](testing/M1.2_VERIFICATION.md) · [首审](testing/M1.2_INDEPENDENT_AUDIT.md) · [整改复审](testing/M1.2_REAUDIT.md) · [复盘](retrospectives/M1.2_RETROSPECTIVE.md)
- M1.3 [归档](milestones/M1.3_ARCHIVE.md) · [清单](milestones/M1.3_DELIVERY_CHECKLIST.md) · [数据交付](testing/M1.3_DELIVERY_REPORT.md) · [商品字典归档](delivery/M1.3_PRODUCT_DICTIONARY_ARCHIVE_REPORT.md) · [复盘](retrospectives/M1.3_RETROSPECTIVE.md)
- M1.4 [实施合同](milestones/TC-M1.4-02-IMPLEMENT-01.md) · [阶段裁决](ROADMAP.md#m14-goal-qa-closed) · [S01-A 验收](milestones/AGENT_S01_A_01_ACCEPTANCE.md) · [Web 验收](milestones/S01_WEB_ACCEPTANCE.md)

## 状态约定

- **已确认**：有用户明确选择或已确认摘要支持；不等于已实现。
- **建议**：原草案或本次整理提出的方案，不能自动变成冻结需求。
- **待补录**：已知原讨论存在，但当前缺少对应确认记录或完整正文；不表示重新打开已冻结需求。
- **待设计**：产品方向下的技术、数据或交互细节，尚未形成实施规格。
- **未验证**：没有执行证据，不能标记验收通过。

用户已明确 M0.1 产品需求冻结。本次是在还原冻结记录；证据不完整的条目保留缺口，不用推测补齐。

## 来源登记

原对话：[项目启动说明](chatgpt-conversation://6af2d944-c11c-83ee-89c0-dd4805d7bff9)。以下编号供全部文档引用。

| 来源 | 可核实内容 | 限制 |
| --- | --- | --- |
| E01 | 原对话用户消息 `20d8fe90-3500-4e7d-be36-00b7b80f6528`：V1 固定演示账号、服务端认证上下文，V2 正式 JWT 登录 | PRD-05 助手正文不可读 |
| E02 | 原对话用户消息 `c27611af-8a83-407f-abaa-a0446c28798e`：基础多轮上下文，不实现完整历史会话管理 | PRD-06 完整边界待补录 |
| E03 | 原对话用户消息 `434c7849-a56f-411c-a539-084437eeeff3`：采用求职作品集验收标准 | PRD-07 具体清单待补录 |
| E04 | 原对话用户消息 `1709cd66-8153-45bf-b7e4-32073593a933`：M0.1 已冻结，在 M0.2 前归档讨论产物 | 无代码完成声明 |
| E05 | 本次用户补充的 PRD-01 V0.1 草案 | 指标、非目标、分工原则在原文中带建议措辞 |
| E06 | 本次用户补充：PRD-01 已确认，采用 C，先自然语言查询，再做一个代表性多步骤分析；附 PRD-02 草案 | PRD-02 此时仍为草案 |
| E07 | 本次用户补充：PRD-02 V1.0 已确认；附 PRD-03 草案 | 相同内容补充两次，按一份记录处理 |
| E08 | 本次用户补充：PRD-03 V1.0 已确认、S01/S02/S03/S05 必做；附 PRD-04 草案及 B/C 讨论 | 当时仍为建议，后续确认见 E09 |
| E09 | 2026-11-11 本次用户明确回复：“确认 采用简化版C” | 确认 PRD-04 简化版 C 及其范围；具体协议与交互细节仍待设计 |
| E10 | 原对话用户消息 `4f138335-7f6f-4e8c-9578-cc2fe3348985`：V1 使用有效已支付订单销售额，暂不生成支付后退款数据 | 助手详细正文仍为引用占位符 |
| E11 | 原对话用户消息 `75e1e301-17dc-4365-99e0-cc4c6e78a175`：未完成月份和季度默认同进度环比 | 具体边界算法的原助手正文不可读 |
| E12 | 原对话用户消息 `f3728052-d7d7-4784-8431-8d0866ee5422`：采用业务规则驱动、固定随机种子与场景注入的模拟数据方案 B | 不表示生成器已经实现 |
| E13 | 原对话用户消息 `69e00dee-02e4-4179-9c55-2ad6abbdf4ec`：确认三状态、业务约束、建议规模、演示参考时间规则，要求冻结 M0.2 V1.0 | 详细助手正文不可读；具体配置值未能核实 |
| E14 | 原对话用户消息 `3aa8e560-124e-44e4-bcfb-918a7e2e5751`：开始业务数据模型设计，不一次生成完整数据库表结构 | 界定业务设计与物理建库的边界 |
| E15 | 2026-11-11 本次用户归档请求：五实体、货币/时区/支付归期、比较规则、固定参考时间、数据目标、独立校验、场景映射与阶段状态 | 作为本次归档直接依据；规模为目标；不虚构测试或建库 |
| E16 | 原对话用户消息 `02b6f6fd-37f8-49e0-87ae-1bbd45045b86`：统一 BIGINT 自增主键，订单另设唯一业务编号，确认 M0.3-01 | 助手字段细节不可读 |
| E17 | 原对话用户消息 `d5b83be3-fc01-4469-81e1-c3f71195c6cd`：确认 M0.3-02 精简三张维度表方案 | 完整字段清单不可读 |
| E18 | 原对话用户消息 `afba12ad-0145-450e-8141-777ac3eb95a6`：确认 M0.3-03 精简交易表及金额规则 | 助手详细规格不可读 |
| E19 | 原对话用户消息 `acb0061f-2897-4dd5-8442-dccd86330e2e`：确认 M0.3-04 精简索引、受控查询及 Prisma 映射，进入最终验收 | 无执行结果证据 |
| E20 | 原对话用户消息 `b53de5d1-9836-4b9e-9fa8-be133dc9ae0e`：M0.3 最终验收通过，正式冻结 V1.0，要求创建文档并更新索引/里程碑 | 为设计验收，不是数据库或产品测试通过 |
| E21 | 2026-11-11 本次用户执行归档请求：五表、五关系、主外键、精度、三状态、金额、上海时间、同进度、固定参考时间、四场景、索引、Prisma/DTO、受控工具及 CHECK 边界 | 本次归档直接依据；字段长度/精度等落档规格来源边界见数据库设计第 1 节，不冒充历史原文 |

2026-11-11 调用原对话读取接口，返回最近五轮、无更早游标；助手消息仅为内容引用占位符。E05～E08 来自用户在本次聊天补充的历史文本。补录文本中的“当前任务”是历史状态，不指令本次继续逐项制定 PRD。

本次归档再次读取原对话最近十轮，实际返回五轮 M0.2 用户确认、无更早游标；登记为 E10～E14。历史助手正文仍不可读。本次边界操作释义见业务模型，不将其冒充历史逐字原文；具体 demo_as_of 与种子数值留待 M0.3 配置。

M0.3 归档于 2026-11-11 再次读取原对话最近十轮，实际返回五轮 M0.3 用户确认，无更早游标、无附件，登记为 E16～E20；助手正文仍仅为引用占位符。本次按 E21 执行实际文件归档。字段字典与展示规则按本次规格记录，不声称恢复不可读历史正文；demo_as_of、种子、数据集覆盖日期的具体值仍须在实施配置中落定。

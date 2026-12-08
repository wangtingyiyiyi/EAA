# Enterprise Analytics Agent 里程碑状态

更新日期：2026-12-08（Asia/Shanghai）。本表分别记录设计冻结与工程验证；M0 阶段的设计通过不代表产品开发或测试通过。

## 当前状态

- **V1 MVP 已验收关闭。** 2026-12-08，用户以 `1e10af0` 为基线接受现有 MVP 范围的最终验收。四个必做场景、AC-08/09、AC-P02、经营概览及问答恢复均已验收。5189 日常问答的用户结论、Mock 回归和原始证据缺口见 [V1 最终验收](milestones/V1_WEB_ACCEPTANCE.md#v1-mvp-closed)。
- M1.3 数据交付已获 Main 批准为 **Data Ready（22/22）**；批准证据与已接受风险见对应验收归档。下方历史章节保留各时点原义。
- M1.3 整个里程碑暂未认定关闭；Data Ready 不自动等于里程碑关闭或授权下一阶段。
- 协作流程以 [AI 协作协议 V3](engineering/AI_COLLABORATION_PROTOCOL.md)为唯一权威来源。
- M1.4-02 两项 Node 只读销售工具及测试已由 Main 验收并提交 `da78e78`，Task **DONE**；[验收与提交记录](#m14-02-accepted)保存完整 hash、QA 结论及当时的保留项。
- M1.4-03 已由 Main 验收并提交 `74d5c4c`，Task **DONE**；[工程验收记录](#m14-03-accepted)登记内部 HTTP 入口、测试目录和标准类型检查。R-02 已解决。
- [AGENT-S01-A-01 已验收](#s01-a-01-accepted)，Task **DONE**，工程提交 `fbdb336`。固定十月真实 Agent E2E 的独立 QA 与正式 Evaluator 均通过 EV-01～18。下方 M1.4-02/03 的验收限制与后续计划保留各自时点含义。
- [S01 Web 问答入口已验收](#s01-web-accepted)。Main 已验收固定十月真实浏览器查询，代码已推送至 `origin/main`（`e86458c`）。
- [S01-B 相对时间的固定本月用例已验收](milestones/S01_WEB_ACCEPTANCE.md#s01-b-web-accepted)，工程提交 `073beb5` 已推送至 `origin/main`。真实查询为 **¥1,557,228.00、257 笔**，Ledger **V6 r66**，实际扣账 **2M/1T**。
- [V1 四个必做场景的 Web 交付与验收](milestones/V1_WEB_ACCEPTANCE.md)汇总 S01、S02、S03、S05 的已交付功能和真实用例。S05 原增长纠偏用例为 **+7.27%**，工程提交 `25aa10b` 已推送至 `origin/main`。用历史基准验证的[真实下降分支](milestones/V1_WEB_ACCEPTANCE.md#s05-real-decline-accepted)也已验收，降幅 **−15.63%**，同一 Run 执行季度比较和客户拆解，独立 Ledger **r12** 实扣 **3M/2T**。
- [AT-17 和 AT-18 正式库只读验收](#m14-at17-at18-accepted)均为 **PASS**。
- [M1.4 Goal QA](#m14-goal-qa-closed)通过，用户确认按销售分析主链路关闭 M1.4。[AC-08/09](milestones/V1_WEB_ACCEPTANCE.md#ac-08-09-accepted)已另行验收通过。
- [AC-P02 基础语义追问](milestones/V1_WEB_ACCEPTANCE.md#ac-p02-accepted)已通过真实 Web 验收，工程提交 `0d16e4c` 已推送至 `origin/main`。同一对话刷新恢复后，追问重新查询完整上月，独立验收账本 **r14** 合计实扣 **4M/2T**。
- [经营概览](milestones/V1_WEB_ACCEPTANCE.md#overview-web-accepted)已验收，工程提交 `35f7722` 已推送至 `origin/main`。首页 `/` 显示本月已支付销售额 **¥1,557,228.00**、**257 笔**和同进度环比 **+41.16%**，五区合计与全局金额一致。首轮只读取数及页面回放均已核对，`/chat` 与原对话恢复通过 Mock 回归。
- [问答恢复闪字修复](milestones/V1_WEB_ACCEPTANCE.md#chat-restore-accepted)已验收，工程提交 `fb57ee2` 已推送至 `origin/main`。对话恢复满 250 毫秒仍未完成才显示骨架，用户在 5173 手动确认从经营概览、问题示例和服务诊断进入 `/chat` 均无闪字。
- [Web 示例与滚动修复](milestones/V1_WEB_ACCEPTANCE.md#v1-web-examples-and-scroll)均已验收并推送至 `origin/main`。`/example` 共 52 道题，9 道已支持，43 道待支持（`93d8b6f`）。应用外壳固定，滚动限于各页业务内容区（`84d3d6a`）。待支持清单仅供未来能力参考，未列入下一步实施计划。
- 近期 Web 交付已验收并推送至 `origin/main`。主动停止与阶段记录（`3eec47f`）、`/sys` 服务诊断（`a2cb459`）、工作台页头（`5485c9c`）和 `/example` 左右布局及英文标题（`ced268e`）见 [Web 验收归档](milestones/V1_WEB_ACCEPTANCE.md)。

| 里程碑 | 状态 | 归档及边界 |
| --- | --- | --- |
| M0.1 产品需求 | 已冻结 | [PRD](product/PRD.md)、[MVP](product/MVP_SCOPE.md)、[ADR-001](decisions/ADR-001-v1-scope.md)、[验收标准](testing/ACCEPTANCE_CRITERIA.md)；保留原有历史正文缺口及未验证状态 |
| M0.2 业务数据模型 V1.0 | **已冻结** | [业务数据模型设计](architecture/BUSINESS_DATA_MODEL.md)；五实体、销售/时间口径、业务约束、模拟数据目标与校验设计已归档；不代表建库或测试完成 |
| M0.3 数据库设计 V1.0 | **已冻结，最终设计验收通过** | [数据库设计](architecture/DATABASE_DESIGN.md)、[ER 图](architecture/ER_DIAGRAM.md)、[查询与索引](architecture/QUERY_AND_INDEX_DESIGN.md)、[ADR-002](decisions/ADR-002-database-design.md)；五表/关系/约束、四场景查询、索引与 Prisma/DTO/Node 边界已归档；该行记录设计冻结，数据库落地与验证见M1.2，分析工具与产品验证仍未完成 |
| M1.1 Monorepo 与本地开发环境 | **已验收、已归档（工程范围）** | [阶段归档](milestones/M1.1_ARCHIVE.md)； pnpm workspace、三应用/共享包、实际依赖安装与锁文件、build/typecheck、Node 5 项测试、pytest 2 项、真实健康链路与浏览器检查均通过；见 [验证记录](testing/M1.1_VERIFICATION.md)。该阶段当时仅预留PostgreSQL/Prisma/DeepSeek；数据库后续交付见M1.2 |
| M1.2 PostgreSQL / Prisma 数据库基线 V1.0 | **工程阶段已关闭；Engineering READY / Learning Pending** | [阶段归档](milestones/M1.2_ARCHIVE.md)、[实测记录](testing/M1.2_VERIFICATION.md)、[首轮独立审计](testing/M1.2_INDEPENDENT_AUDIT.md)、[最新整改复审](testing/M1.2_REAUDIT.md)；五表Schema、初始Migration、CHECK/部分索引、两库真实迁移/连接、40项数据库检查及完整build/typecheck通过；设计差异与跨行约束责任保留 |
| M1.3 Seed 数据初始化 | **数据交付已验收 / Data Ready（22/22）** | [验收归档](milestones/M1.3_ARCHIVE.md)、[清单](milestones/M1.3_DELIVERY_CHECKLIST.md)、[复盘](retrospectives/M1.3_RETROSPECTIVE.md)；Main 已接受独立审计与非阻塞风险，E04 已确认；两个 Backlog 已逐项复核，REQ / ENG 仍全 Deferred。个人学习待自评、未验证；M1.4-02 已验收并提交，后续任务未自动授权 |
| M1.4 销售分析基础与只读工具 | **已按销售分析主链路关闭，Goal QA PASS** | 基础 `ef9b520`；两项 Node 工具 `da78e78`；内部销售 HTTP、独立销售测试目录和类型构建链 `74d5c4c`；真实 Agent S01-A `fbdb336`。见 [M1.4-03 验收](#m14-03-accepted)和 [S01-A 验收](#s01-a-01-accepted)。R-02 已解决。真实 Web 用例及 S05 两个已验收分支见 [V1 Web 验收](milestones/V1_WEB_ACCEPTANCE.md)。[AT-17/18 正式库只读验收](#m14-at17-at18-accepted)均 PASS。[关闭裁决](#m14-goal-qa-closed) · [独立 V1 收尾项](#v1-interaction-closeout)。 |

以下保留M0.3归档时的历史状态；M1.1/M1.2的新增授权与实际运行结果见后文，当前状态以上表为准。
不推测 M0.3 以外的正式排期或交付日期。M0.2 的规模数字为目标，不是硬性条数验收条件。当前没有数据库、生成数据或产品测试执行记录。

## 状态变更记录

| 日期 | 变更 | 依据 |
| --- | --- | --- |
| 2026-11-11 | 建立里程碑状态表，保留 M0.1 冻结状态；归档 M0.2 V1.0 为已冻结，M0.3 为待开始 | 文档索引 E04、E10～E15；仅文档归档 |
| 2026-11-11 | 用户批准 M0.3 最终设计验收，正式冻结 M0.3 V1.0 并完成四份专题文档归档 | 文档索引 E16～E21；只完成设计文档及静态核对，不表示建库、迁移、seed、性能或产品验收通过 |

## M0.3 后续实施交接

以下为M0.3归档时的交接记录。Schema/migration/数据库核验已在M1.2完成；业务工具、数据生成与其他条目未因此完成，不新增工期承诺：

- 编写并审阅实际 migration、Prisma schema 与 Node 只读业务工具；在隔离环境创建数据库并核验 PK/UNIQUE/五条 FK/CHECK/索引。
- 落定带时区的固定 demo_as_of、随机种子、数据集/场景版本与覆盖清单；实现事务化金额/非空明细/区域/状态校验，支付后不可任意改写。
- 实现 Asia/Shanghai 时间窗口、同进度截断、Decimal 确定性计算与 BigInt/Decimal DTO；补齐受控上下文、追问/取消等协议。
- 实际生成数据并完成独立 seed 校验、四场景/边界/并发验证，再记录 EXPLAIN 和性能证据；产品验收仍依据 M0.1 验收文档，当前未执行。

M0.2 文档的“M0.3 待开始”及待细化清单保留为当时记录；五表物理规格和查询/索引设计已由本轮补充，数据集字面配置、实现与测试仍待完成。原会话详细助手正文不可读的来源限制继续保留，未据此捏造历史字段原文或运行结果。


## M1.1 工程实施与验收（2026-11-11）

依据本次用户请求实施，未改变 M0.1/M0.2/M0.3 冻结决策。工程版本为 package.json 0.1.0；
初始目录没有 Git 仓库，本次没有创建提交。已完成 apps/web、apps/api、apps/agent、packages/shared，
配置本地环境示例、启动与验证脚本；实际安装并锁定依赖。React → Node → Python 的健康链路与失败传播均已执行验证。

验收结果：**M1.1 已验收，仅限工程骨架和健康连通性**。Node 测试 5/5、pytest 2/2、
build/typecheck、生产预览健康 smoke、真实浏览器成功链路与模拟错误界面、开发服务启动/关闭均通过。
证据、准确版本、日志、警告与全部文件变更见 [M1.1_VERIFICATION](testing/M1.1_VERIFICATION.md)。

环境限制：沙箱内 DNS/本机套接字受限，已通过获准的沙箱外执行完成相应检查；
本机未找到 psql/docker，未验证 PostgreSQL 连接。数据库连接只配置在示例变量中，Prisma/DeepSeek 仅预留；
未执行 migration/seed/模型请求或业务/产品验收。Vite 包体积与 Starlette 测试依赖弃用警告非阻塞，未隐藏。
本次无 M1.1 阻塞项。测试服务已停止，使用根目录 `pnpm dev` 可重新启动。

待用户审阅：工程交付与页面呈现；未来数据库环境与实际凭据在对应实施范围内确认。
M1.2 未启动，本条记录不授权或宣称其实施完成。

| 日期 | 状态变更 | 依据 |
| --- | --- | --- |
| 2026-11-11 | M1.1 从实施到工程验收通过；M1.2 未启动 | 本次用户明确工程请求及实际执行结果，见验证记录；不代表数据库、Agent 业务或产品验收通过 |


## 工程目录迁移（2026-11-11）

M1.1 工程复制到用户指定的独立 workSpace 目录后，按锁文件离线安装并重新验证；
build、typecheck、Node 5/5、pytest 2/2、健康链路与浏览器检查均通过。
初始化本地 Git main，无远程仓库或推送；未升级或联网下载任何新工具/依赖。
详情与旧副本清理状态见 [迁移记录](testing/RELOCATION_VERIFICATION.md)。M1.2 仍未启动。

迁移验证后，旧工程代码/文档/依赖及缓存已清理；旧副本删除后的健康链路和浏览器复测通过。
代码与文档仅在用户 workSpace 下独立维护；本地 Git main，无远程或推送。


## M1.1 V1.0 文档归档（2026-11-12）

根据用户本次请求，补齐阶段归档、工程架构、ADR-003、本地开发和代码导读，统一入口与验收证据。
工程基线为 978c116，应用版本仍为 0.1.0；归档文档 V1.0 不代表生产版本或新增发布。
历史运行验证日期仍为 2026-11-11。本次仅核对已有日志、代码/锁文件和文档，未重新运行测试或服务。
M0 冻结专题、原验收与迁移报告保留。没有依赖/工具下载、环境升级、业务实现、部署或推送。

| 日期 | 状态变更 | 依据 |
| --- | --- | --- |
| 2026-11-12 | M1.1 保持工程验收通过，补充“已归档”状态 | 用户归档请求与 [M1.1 V1.0 归档](milestones/M1.1_ARCHIVE.md)；M1.2 仍未启动 |


## M1.2 实施、验收与归档（2026-11-14）

依据文档索引E26～E28，用户已完成验收并要求归档。状态：**M1.2 V1.0已验收、已归档**。
交付为PostgreSQL17.11项目专用实例、Prisma CLI/Client6.19.0及锁文件、五表Schema与初始迁移、
CHECK/两个PAID部分索引、数据库连接与40项检查；两库迁移与完整build/typecheck、M1.1回归通过。
实现差异（PENDING_PAYMENT、paid_amount、line_amount、维度code、金额非负）已在阶段归档记录，未覆盖冻结原文。
跨行合计、非空明细、事务写入与后续独立数据校验仍有明确责任边界；数据库工程验收不等于产品/生产验收。

运行验证见[实测报告](testing/M1.2_VERIFICATION.md)，归档入口见[M1.2 V1.0](milestones/M1.2_ARCHIVE.md)。
本次只做文档归档与静态一致性核对，未将原运行结果记为本次重跑，未提交或推送代码。
M1.3仅登记为未启动；固定demo_as_of、随机种子、场景数据与独立seed校验留待单独实施。

| 日期 | 状态变更 | 依据 |
| --- | --- | --- |
| 2026-11-14 | M1.2从实施/验证通过更新为已验收、已归档；M1.3未启动 | 用户“验收结束”及“OK,归档M1.2”；文档索引E26～E28与真实执行记录 |


## M1.2首轮独立验收门禁（2026-11-14，历史记录）

用户要求在M1.3之前独立审计M1.2，旧工程验收与归档不自动满足该新增门禁。
[独立审计](testing/M1.2_INDEPENDENT_AUDIT.md)：**NOT READY**。
独立重跑Prisma校验/生成、完整typecheck/build、连接与40项数据库检查均通过；真实迁移记录、系统目录和一次性schema从零重放已核实。
待整改项：AUD-01，继承环境中的TEST_DATABASE_URL未隔离出Python/Vite；AUD-02，Git工作流V1.0已在原会话确认但尚未找到仓库规范归档。
本次只写审计文档及门禁入口，未修复被审计代码、未提交/推送审计文档，也未启动M1.3。
整改后固定新Commit复审，只有审计通过并经用户确认READY才可开始M1.3。


## M1.2整改复审门禁（2026-11-14）

用户授权修复、测试、复审后，共享过滤函数已覆盖Python、Vite dev和smoke预览环境，Node/Prisma配置保持正常。
整改代码固定提交4305cef；Git工作流归档cdd3d28及索引均已核实。
本次3项隔离回归、Prisma校验/生成、typecheck/build、数据库40项、API5/5、Python2/2和真实smoke均通过；独立Standards/Spec复审无阻塞。
[整改复审报告](testing/M1.2_REAUDIT.md)：**READY，待用户确认READY**。AUD-01/AUD-02已关闭，原NOT READY报告与失败记录保留历史。
M1.3继续未启动；用户确认READY之前不进入下一里程碑，本次不实施seed、分析工具或Agent。


## M1.2 正式工程关闭（2026-11-15）

依据用户本次两项收尾授权，已核实仓库内独立审计/整改复审 READY 报告、M1.2 复盘、设计/测试原始证据与 Git 交付完整性，正式关闭 M1.2 数据库工程阶段。当前状态为 **Engineering READY / Learning Pending**。完整关闭依据、固定提交及独立审计 Work Thread 引用见[阶段归档第 8 节](milestones/M1.2_ARCHIVE.md#8-正式工程关闭2026-11-15)。历史报告中的“待用户确认”保留为当时状态，当前状态以本表及本节为准。

个人练习 P01～P06、Q01～Q07 表达及真实贡献证据仍待验证，学习自评原文不变。无工程归档阻塞；本次只做静态核验和文档关闭，不重跑应用/数据库测试。M1.3 **未启动**：可以进入方案设计，等待用户单独授权，本次不编写 Seed 方案。

## M1.3 正式范围调整与实施准备（2026-11-16）

依据本次用户提供的完整批准正文，[最终精简交付清单 V1.0](milestones/M1.3_DELIVERY_CHECKLIST.md)已归档。保留核心业务数据规则，简化非必要工程验收，尽快完成数据准备后进入 API / Agent 开发；本次尚未开始代码实现。历史冻结文档及 M1.2 已执行迁移保持原文。

[项目管理机制 V1.1](engineering/PROJECT_MANAGEMENT.md)以本文件为 Delivery Roadmap，关联[Product Backlog REQ-001～007](product/PRODUCT_BACKLOG.md)和[Engineering Backlog ENG-001～008](engineering/ENGINEERING_BACKLOG.md)。全部 Deferred，明确不进入 M1.3；每次里程碑复盘同时检查两个 Backlog，只有明确确认后才进入实际开发范围。基础事务保护、基本环境校验、核心单元测试仍属于 M1.3。

完成标准为 Schema Ready、Data Ready、Analysis Ready、Developer Ready 和 Milestone Ready，均以精简清单和真实证据为准，当前全部待实施验证。S05 先核验下降前提，不保证数据必然下降。本次仅设计归档与实施准备，无 Seed、迁移、数据库初始化或业务工具 / Agent 实施；上文“等待设计授权”等为历史状态。

冻结参数及与旧记录的差异见 [M1.3 Seed 设计](architecture/M1.3_SEED_DESIGN.md)，交接入口见 [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md)。时间范围为 [2024-11-01 00:00:00+08:00, 2026-11-15 20:00:00+08:00)，未生成任何数据。具体产品字典已于 2026-11-16 按 Main 批准的 [Product Dictionary V2.0](architecture/PRODUCT_DICTIONARY_V2.md)完整归档，含 50 行稳定编码、固定模拟 CNY 价格及仅用于 Seed 配置的 sales_unit；Main 已于 2026-11-17 通过 M1.3-DESIGN-ARCHIVE-01 批准 D01～D11 并统一归档至 Seed 设计，D08 明确沿用字典英文品类编码。月订单对象键已补充冻结于 Seed 设计第 2.1 节，剩余实施阶段事项见第 8 节；不再将已决抽样、字段和验收规格列为待设计。仅文档归档，M1.3 仍为实施未启动、0/22。

## M1.3 Seed 实施证据交付（2026-11-17）

按 M1.3-SEED-IMPLEMENT-01 授权完成代码、迁移、测试、正式初始化与独立核算；基线 main `4cb75392af7ca667b13b996fa4db04cb75fa86ee`，实现 `7deb3135d24051e49cf950fd2ff9b0693d75580b`。见[交付报告](testing/M1.3_DELIVERY_REPORT.md)和[使用说明](development/M1.3_SEED.md)。当前仅记录实施与证据，不宣告 Data Ready 或 Main 验收通过；前文未实施状态保留历史语境，Deferred 与下一里程碑未启动。

## M1.3 Data Ready 批准与归档待核对（2026-11-17）

Main Decision — M1.3 Data Ready Acceptance：**APPROVED**。Main 接受 M1.3-FINAL-ACCEPTANCE-01，确认数据交付及 Data Ready；5 / 200 / 50 / 10,588 / 28,169，销售额 ¥66,785,233.00。E04 已确认，清单 22/22；客单价软目标、S05 无下降及本地日志限制为已接受非阻塞风险。

[验收归档](milestones/M1.3_ARCHIVE.md)及[九章复盘](retrospectives/M1.3_RETROSPECTIVE.md)记录批准、证据与两个待办池逐项检查。REQ-001～007、ENG-001～008 均 Deferred；不把字段或局部测试记作完整未来能力。正式关闭须由 Main 核对本次归档；本轮不接触数据库，不改动正式数据，不启动下一里程碑。前文待确认状态保留原交付时点语境。


<a id="m14-02-accepted"></a>

## M1.4-02 验收与正式提交（2026-11-24）

**状态：Main 已验收并提交，TC-M1.4-02-IMPLEMENT-01 为 DONE。** Main 在知悉 QA 结论和保留项后明确指示执行本地 Git 提交，并要求同步“已验收并提交”的文档状态。该结论仅覆盖本 Task，不关闭 M1.4 Feature / Milestone。

### 正式基线与范围

| 项目 | 已核实记录 |
| --- | --- |
| 分支 | `main` |
| 实施及 QA 基线 | `e48b4aabf0f7e8c47773942532c6789d249fdb88` |
| 正式实现提交 | `da78e7804a63997ca6f88f9197de574c76fe7836` |
| 提交信息 | `feat(sales): add read-only sales analysis tools` |
| 冻结来源 | M1.4-01 基础 `ef9b520`；M1.4-02 设计及合同归档 `80dabf4`；R-01=A / R-02=A 不变 |
| 提交边界 | 原七文件：Repository / tools 各自源码与单元测试、`apps/api/database-tests/sales-tools.test.ts`、`apps/api/package.json`、`scripts/database.mjs`；1483 行新增、20 行删除 |
| Git 结果 | 提交内容与最终 QA 快照一致；实现提交后工作区干净，未推送。本次文档同步开始时 HEAD 为上述正式提交 |

交付包括固定参数化 SQL、可信上下文、RepeatableRead / READ ONLY / 事务局部期限、逐单完整性与全量对账、精确金额、区域 DESC DENSE_RANK 和 TopN / remainder，以及测试库前置门禁、串行执行和失败传播。共享 DTO、基础模块、Schema、迁移、Seed、Agent、Web、依赖和锁文件未纳入该实现提交。

### Engineering QA 与证据来源

Node Engineer 聊天 `01a2072f-3187-77e1-b389-15a20241172f` 保存 Main 实施及指定测试库有限夹具授权、修订 Delivery Report 和实际数据库执行证据；QA Engineer 聊天 `01a20754-7d67-7400-9b42-a9e488549efd` 保存 `QA-M1.4-02-IMPLEMENT-01` 各轮独立报告。以下是既有执行与审阅结果的归档摘要，本次文档同步未重跑测试、连接数据库或重新执行工程 QA。

| 检查 | 结果与证据边界 |
| --- | --- |
| 首轮缺陷 QA-01～04 | 第二轮独立 QA 确认均已修复：门禁失败阻断夹具、query / commit 过期分类、数据库串行及失败码、维度零基数警告 |
| QA-05 测试缺口 | 2026-11-24 定向复核 PASS，正确 Mock 行集、分阶段拒绝断言、连接释放、零子进程与真实门禁成功路径已验证；QA-01～05 均已关闭 |
| API 回归与独立探针 | Node 在 QA-05 修复后 API 55/55 PASS；第二轮 QA API 55/55、门禁 / 执行器探针 27/27、业务 / 事务 / 错误探针 18/18 PASS；QA-05 定向测试 1/1、内存敏感性验证 3/3 PASS |
| 类型检查 | shared 标准 noEmit、API/shared 联合内存 noEmit PASS；联合检查为 20 个 API root files、2 个内存声明、文件写入 0；标准 API 独立检查仍 FAIL，见 R-02=A 保留项 |
| 真实 PostgreSQL | Node 在指定 `enterprise_analytics_test:55432/public` 执行原 40 项约束检查及 5 项销售集成测试，通过；两个文件串行、隔离事务强制回滚、五张业务表夹具残留均为 0。QA 已审阅日志，QA 自身未连接数据库、未重跑集成测试（NOT RUN） |
| 最终内容身份 | QA-05 首尾快照 `f169a7a178f79f88fbae75cb4058da8db175ef0512e335ed29c1b5037ee328f8` 一致；提交前复核完整快照相同，提交后核对七文件内容均一致 |

### 保留项与后续边界

- **AT-17：NOT VERIFIED。** 未连接正式库开展持久化正式数据的独立核算；测试库结果不替代该项。
- **AT-18：NOT VERIFIED。** 未执行正式库固定 SELECT 的执行计划 / BUFFERS / 耗时检查；仍需单独只读授权。
- **R-02=A：已接受的类型检查限制继续披露。** 标准 API 独立检查因旧 shared dist 缺少销售类型声明而失败；未刷新 dist，联合检查 PASS 不等于独立检查 PASS，也不豁免新增类型错误。
- **数据库证据来源保留。** 真实行为由 Node 运行、QA 审阅；独立 QA 未重跑数据库。commit 期限分类的独立复核使用实际 Prisma 错误类隔离探针，未在数据库重新制造 commit 过期。Node 首次残留查询因物理列名错误失败，改为 `order_no` 后通过；该次失败无写入。
- **产品与里程碑边界保留。** 本次只验收 Node 业务工具；HTTP、Python Agent、LLM、Web 及 S01/S02/S03/S05 产品端到端验收未完成。M1.4 整体关闭仍由 Main + Chat Goal QA 决定；M1.4-03 目标、合同和负责人仍待 Main 确认，任何后续 Task 均未自动授权。

历史冻结设计、合同正文及原验收矩阵保持原文；其中“暂停”“IMPLEMENTATION NOT AUTHORIZED”“NOT VERIFIED”等描述属于冻结时点，当前 Task 状态以本节为准。M1.3 已接受的 Data Ready 及其整体关闭待核对状态不因本次交付改变。


<a id="m14-03-accepted"></a>

## M1.4-03 验收与正式提交（2026-11-24）

**状态：Main 已验收并提交，TC-M1.4-03-IMPLEMENT-01 为 DONE。** Main 在收到目录与 TypeScript 修订的独立 QA PASS 后明确指示提交，并要求记录“已验收并提交”、commit 与 R-02 解决状态。本 Task 的完成不关闭整个 M1.4。

### 正式基线与交付范围

| 项目 | 记录 |
| --- | --- |
| 分支 | `main` |
| 实施及独立 QA 基线 | `d022de8100af8f7c6070a6844fb3a502c7740cf5` |
| 正式提交 | `74d5c4ca10c0531243af589d7bddb77f86b7ba62`（`74d5c4c`） |
| 提交信息 | `feat(api): expose internal sales metrics gateway` |
| 交付范围 | 内部销售 HTTP、鉴权及可信装配、生命周期与安全错误、七个销售单测独立目录、标准类型/构建入口及 README/非敏感配置说明 |
| Git 统计 | 14 个文件，829 行新增、37 行删除；六个已跟踪测试识别为重命名，新增 gateway 业务模块与 gateway 测试 |
| 内容核对 | 提交前后全部 14 个现存文件与最终 QA 内容哈希一致，六个旧测试路径已移除；提交后工作区干净 |

只开放 `POST /internal/tools/get_sales_metrics`，loopback-only、内部 Bearer 鉴权，复用既有 Repository/Tools，Node 注入可信上下文。七个销售单测由 `apps/api/src/sales/` 移至 `apps/api/tests/sales/`；生产编译排除测试，标准类型检查包含测试。Shared DTO、SQL/业务计算/事务口径、Prisma、迁移、Seed、数据库测试、Agent/Web 业务、依赖和锁文件均未改变；ignored dist 不在提交中。

### 独立 QA 与验证证据

原 Node Engineer 聊天 `01a2072f-3187-77e1-b389-15a20241172f` 保存交付及修订报告；原 QA Engineer 聊天 `01a20754-7d67-7400-9b42-a9e488549efd` 保存各轮 `QA-M1.4-03-IMPLEMENT-01` 报告。以下引用既有执行证据，本次文档维护未重新运行测试、服务、数据库或模型。

| 检查 | 最终结果与证据边界 |
| --- | --- |
| 原四项缺陷 | 启动即关闭、未完成 JSON 期限、异常启动日志脱敏、完整响应示例均已修复；修复独立复审于 2026-11-24 19:10 PASS，AC-01～12 通过 |
| 目录/类型独立复审 | 2026-11-24 19:28:24～19:32:50；PASS，无 BLOCKER/MAJOR/MINOR；四项既有修复继续关闭 |
| 测试保全 | 63/63 PASS，零跳过/取消/待办；七个移动测试与前版本内容比较通过，仅必要路径调整 |
| 标准类型检查 | shared 标准检查、`pnpm --filter @eaa/api typecheck`、根 `pnpm typecheck` 均由 Node 和 QA 实际执行 PASS |
| 声明恢复 | QA 分别制造缺失声明、陈旧销售声明，直接编译器按预期失败，标准 API/根检查自动重建 shared 后 PASS |
| 生产构建 | Node 的 API 与根 build PASS；QA 独立 API build PASS，11 个业务 JS、零测试文件；QA 未独立重跑根完整 build |
| 固定 S01 真实 HTTP | 19:10 修复复审中独立执行一次 2026-10、scope={}、无 baseline 的有限只读查询，返回 `2483540.00` CNY、369 单、AOV `6730.46`，与已验收 M1.3 独立预期一致；目录/类型末轮未重跑数据库 |
| 编辑器边界 | 截图 TS2305 已由编译器复现并修复；未直接观察 VSCode 当前实时诊断，缓存仍可按 README 重新加载 |
| 最终快照 | QA 工作区指纹 `6fb08bc653108cbd35fa4891f44404df50208b35cc275438d2d91191b33ca540`；tracked diff SHA-256 `3d119e23c63dc01065e0c982904e73579f6459386d1c152c18c1c2c6a4dc6475`；提交前复核相同 |

### R-02 解决与保留项

> 此处及下方“下一步”保留 M1.4-03 验收时点记录。真实 Agent 的当前状态见 [S01-A 最终验收](#s01-a-01-accepted)。

- **R-02 已解决。** 旧 shared dist 缺少销售声明是类型错误根因；API 标准 build/typecheck 现在先构建 shared，根命令按依赖顺序调用，标准 API 和全项目类型检查实际 PASS。当前结果不再使用内存联合检查作为替代。
- **AT-17：NOT VERIFIED。** 固定 S01 查询不能替代持久化正式数据的全局/区域/客户/商品独立全面核算。
- **AT-18：NOT VERIFIED。** 正式 SELECT 的执行计划、BUFFERS 与耗时审计未完成。
- M1.4-02 冻结时的 R-02=A、不刷新 dist、七文件范围和当时的标准 API FAIL 继续按原时点保存；Main 随后明确要求目录与 TS 修复，后续授权和新验证不回写历史结果。
- 真实 Python Agent、LLM Tool Calling 和产品端到端验收未完成；M1.4 整体关闭仍由 Main + Chat Goal QA 决定。

### 下一步

第一优先级为跑通真实 Agent S01。[S01-A 实施规范 V1.0](milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)已收敛 118+6 决策与 Preflight 事实，作为唯一规范入口，状态 DESIGN FROZEN。当前仅文档归档，Agent 实施仍未授权；本次状态同步不授权安装、服务启动、数据库或付费模型调用，也不继承上一任务的 Git 提交权限。

<a id="s01-a-01-accepted"></a>
## AGENT-S01-A-01 最终工程验收（2026-11-30）

Main 已接受 S01-A 最终工程验收并确认工程提交 `fbdb336f3c989059b6a7c0f4f36d01889c21455a`，Task **DONE**。固定十月真实 E2E 取得 ¥2,483,540.00 及 369 笔订单，独立 QA 与正式 Evaluator 均为 **EV-01～18 PASS**。

正式 Ledger **V3 r39**，上限 **12M/5T**、累计扣账 **10M/5T**、可用余额 **0M/0T**。保留原有效和不确定预留各 1M，以及六份历史 Trace、两份审计副本和最终 QA Trace。详见[最终验收归档](milestones/AGENT_S01_A_01_ACCEPTANCE.md)。

[实施规范 V1.0](milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)继续保留冻结正文。AT-17/18 保持 **NOT VERIFIED**，M1.4 整体关闭仍待 Main + Chat Goal QA。

<a id="s01-web-accepted"></a>
## S01 Web 问答入口验收（2026-12-01）

Main 在真实浏览器提交一次 2026 年 10 月整体销售查询，确认页面结果为已支付销售额 **¥2,483,540.00**、**369 笔订单**。工程提交 `e86458cfbd8f1341f86b7c9ec5c890797bddca43` 已推送至 `origin/main`。

同一 Run `run_bcf18b9940af464499affc07d7e4ea47` 的 Trace 记录两轮模型调用及一次 HTTP 200 的销售工具查询。正式 Ledger 记为 **V5 r57**，本次扣账 **2M/1T**，本次分配余额 **0M/0T**，八份历史 Trace 与历史账本记录已核对保留。页面结果、Trace 事件及账本哈希见[S01 Web 验收归档](milestones/S01_WEB_ACCEPTANCE.md)。

**AT-17/18 保持 NOT VERIFIED。** M1.4 整体关闭仍待 Goal QA，完整产品场景按原范围继续验收。

<a id="v1-web-delivery"></a>
## V1 四个必做场景 Web 交付（2026-12-02）

S01 销售查询、S02 同进度环比、S03 区域销售排名与 S05 华东季度分析均已交付。各场景已通过的固定真实 Web 用例见 [V1 Web 验收归档](milestones/V1_WEB_ACCEPTANCE.md)。

S05 工程提交 `25aa10b030527b1eca107e6188a21999f71880e2` 已推送至 `origin/main`。华东本季度 **¥987,110.00**，上季度同期 **¥920,195.00**，增加 **¥66,915.00（+7.27%）**，因此跳过拆解。页面、Trace 与独立 Ledger 对应 Run `run_6221132b345944d3b2f20cf50e04a8a9`。Ledger **r7**，本次实际扣账 **2M/1T**，余额 **0M/0T**。[S05 验收证据](milestones/V1_WEB_ACCEPTANCE.md#s05-web-accepted)

S05 下降后的客户及商品拆解已离线验证，真实双工具执行仍待验证。**AT-17/18 保持 NOT VERIFIED。** M1.4 整体关闭仍待 Goal QA。

<a id="m14-at17-at18-accepted"></a>
## AT-17 和 AT-18 正式库只读验收（2026-12-03）

按 V3 在 `main` 的 `3895c732a8f1602e91104ef173e7442f6513cb83` 执行，用户已确认两项通过。目标为项目本机正式验收库 `127.0.0.1:55432/enterprise_analytics`、`public` schema。非超级用户 `eaa` 在强制只读的 `REPEATABLE READ` 事务中执行核验，单条语句超时 5 秒，事务超时 10 秒。实际消耗 **0M/0T**。

- **AT-17 PASS**。独立 SQL 核算北京时间 `[2024-11-01 00:00, 2026-11-15 20:00)` 内的已支付订单。全局、五区、200 个客户和 50 个商品按各自口径汇总均为 **¥66,785,233.00**。**10,588 单、28,169 条明细**逐单对账无差异，无缺明细订单。[M1.3 独立验证摘要](testing/M1.3_VALIDATION.json)
- **AT-18 PASS**。实际 Repository 调用覆盖固定十月全局、演示本月五区、全覆盖期客户及华东十月对九月商品四个样本，业务 SELECT 数依次为 **1、2、2、2**。对相同 SQL 和绑定参数分别采集 **7 条** `EXPLAIN (ANALYZE, BUFFERS)`，与业务返回行数逐条一致。另有 12 条事务控制 SQL。执行阶段耗时 **0.212–26.610 ms**，各计划均无共享块读取、脏化、写入或临时块读写。全覆盖客户分组的规划阶段读取了 3 个共享块。窄时间窗使用支付时间索引，全覆盖查询选择顺序扫描和哈希连接，区域限定样本使用区域和订单明细索引。[固定 SELECT 源码](../apps/api/src/sales/repository.ts) · [验收口径](architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)

M1.4-02、M1.4-03、S01-A 及原 Web 验收中记录的 `NOT VERIFIED` 保留各自时点原义。S05 历史基准的真实下降分支已另行通过验收。[S05 双工具证据](milestones/V1_WEB_ACCEPTANCE.md#s05-real-decline-accepted) · [V1 产品验收标准](testing/ACCEPTANCE_CRITERIA.md)

M1.4 Goal QA 待单独验收，里程碑仍开放。

<a id="m14-goal-qa-closed"></a>
## M1.4 Goal QA 关闭裁决（2026-12-04）

**PASS，M1.4 按销售分析主链路关闭。** 用户按 V3 接受以 `157805d4124dbcf002460f137d33959cf500a2d1` 为基线的只读复核。关闭范围覆盖真实 Web 问答、Node 只读工具、Python Agent、四个必做场景与正式库只读核验。各轮工程验收、历史冻结正文及原时点状态继续保留。

| 验收项 | 结果与证据 |
| --- | --- |
| S01 · AC-01 | **PASS**。固定十月 **¥2,483,540.00、369 单**，演示本月 **¥1,557,228.00、257 单**。S01-A 独立工程验收 EV-01～18 全部通过。[Web 验收](milestones/S01_WEB_ACCEPTANCE.md) · [工程验收](#s01-a-01-accepted) |
| S02 · AC-02 | **PASS**。演示本月 **¥1,557,228.00** 对上月同期 **¥1,103,185.00**，增加 **¥454,043.00（+41.16%）**。[同进度环比证据](milestones/V1_WEB_ACCEPTANCE.md#s02-web-evidence) |
| S03 · AC-03 | **PASS**。五区完整榜单与独立预期一致，华北最低 **¥189,204.00**，五区合计 **¥1,557,228.00**。零销售和并列最低已有离线验收。[五区排名证据](milestones/V1_WEB_ACCEPTANCE.md#s03-web-evidence) |
| S05 · AC-04～07 | **PASS**。原演示基准增长 **+7.27%**，停止拆解。历史基准为 **¥849,143.00** 对 **¥1,006,444.00**，变化 **−¥157,301.00（−15.63%）**。同一 Run `run_276d4e2819e54d629b2feab57abf3e9f` 先比较再拆解客户，两工具均返回 HTTP 200，五项客户贡献与余项守恒。独立 Ledger **r12** 实扣 **3M/2T**。商品拆解、持平、无订单和工具失败由离线证据覆盖。[增长分支](milestones/V1_WEB_ACCEPTANCE.md#s05-web-accepted) · [真实双工具证据](milestones/V1_WEB_ACCEPTANCE.md#s05-real-decline-accepted) |
| AT-17 | **PASS**。全局、区域、客户、商品独立汇总均为 **¥66,785,233.00**，**10,588 单、28,169 条明细**对账无差异。[正式库验收](#m14-at17-at18-accepted) |
| AT-18 | **PASS**。四个固定样本，**7 条业务 SELECT、7 条 EXPLAIN**，执行耗时 **0.212–26.610 ms**。[执行计划与 BUFFERS](#m14-at17-at18-accepted) |

Goal QA 复核引用已有真实执行和离线证据，未重跑业务用例。AC-08、AC-09 剩余交互和语义追问转入独立 V1 收尾，完整 V1 产品验收仍待这些事项的验收。日常问答真实验收仍按其独立会话和账本归档。

<a id="v1-interaction-closeout"></a>
## V1 工作台与语义追问收尾

[验收标准](testing/ACCEPTANCE_CRITERIA.md)与[产品范围](product/PRD.md)继续适用。

| 独立收尾项 | 当前状态 | 验收证据或后续安排 |
| --- | --- | --- |
| AC-08 双栏工作台 | **PASS**，已推送 `3eec47f` | 左栏真实执行阶段、对话和右栏结果按 Run 关联。[真实 Web 验收](milestones/V1_WEB_ACCEPTANCE.md#ac-08-09-accepted) |
| AC-09 执行状态与主动停止 | **PASS**，已推送 `3eec47f` | 通过轮恢复了同一 Run 的停止终态，Trace 为 `run.cancelled`。独立账本 **r7** 实扣 **2M/1T**。[停止与扣账证据](milestones/V1_WEB_ACCEPTANCE.md#ac-08-09-accepted) |
| AC-P02 基础语义追问 | **PASS**，已推送 `0d16e4c` | 「本月销售额是多少？」刷新恢复后追问「那上月呢？」，继承指标并用新 Run 查询完整上月。[真实 Web 验收与扣账证据](milestones/V1_WEB_ACCEPTANCE.md#ac-p02-accepted) |

S04、S06 和 `/example` 待支持题沿用既有安排。Product Backlog 与 Engineering Backlog 的 Deferred 条目保持各自状态。

# Enterprise Analytics Agent — 跨 Thread 项目入口

更新日期：2026-11-17（Asia/Shanghai）。本文件为项目交接入口；历史冻结设计、已实施功能、实施级确认项及 Deferred 长期待办分别记录。

## 当前状态与本次授权

- M1.2 数据库工程已正式关闭：Engineering READY / Learning Pending，见 [M1.2 归档](docs/milestones/M1.2_ARCHIVE.md#8-正式工程关闭2026-11-15)。学习状态不等于工程状态。
- M1.3 数据交付已由 Main 正式接受并确认 **Data Ready**，交付清单 **22/22**（含 E04）。[验收归档](docs/milestones/M1.3_ARCHIVE.md)记录批准与证据；[九章复盘](docs/retrospectives/M1.3_RETROSPECTIVE.md)和两个 Backlog 检查已记录，**收尾归档待 Main 核对后正式关闭 M1.3**。个人学习待自评、未验证。
- 最新任务为 **M1.4-PROTOCOL-UPDATE-01**：仅更新必要协作协议、模板和入口，自 M1.4 起执行 Main-controlled Commit；本次未提交，待 Main QA + 手动 commit，不算正式交付。不运行 Seed、迁移或修改数据库，不启动 M1.4 业务实现。
- 前次 M1.3 Data Ready Acceptance（APPROVED）仅授权当时的最小验收归档、本地文档提交及复盘 / Backlog 检查，不构成后续任务的提交授权；当前正式数据不得据此重新生成、修改或调整。

## 四类记录及阅读顺序

| 类别 | 入口 | 状态 / 边界 |
| --- | --- | --- |
| 已冻结设计 | [M1.3 Seed 设计](docs/architecture/M1.3_SEED_DESIGN.md)、[精简交付清单 V1.0](docs/milestones/M1.3_DELIVERY_CHECKLIST.md)、[Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md) | 固定种子 20261115；[2024-11-01 00:00:00+08:00, 2026-11-15 20:00:00+08:00)，PAID 主数据；详细参数见设计记录 |
| 已实施功能 | [M1.2 实施说明](docs/development/M1.2_DATABASE.md)、[阶段归档](docs/milestones/M1.2_ARCHIVE.md) | 五表、Prisma、初始迁移及约束；M1.3 商品维度与 Seed 的本轮实施证据另见交付报告 |
| 实施级确认项 | [Seed 设计第 8 节](docs/architecture/M1.3_SEED_DESIGN.md#8-实施级细节与确认项) | D01～D11 已归档；D02 月订单对象键已补充冻结，CPython 3.11.15 与随机数消费规则已固定并测试，正式独立实测已记录于 M1.3 使用说明与交付报告 |
| Deferred 长期待办 | [Product Backlog](docs/product/PRODUCT_BACKLOG.md)、[Engineering Backlog](docs/engineering/ENGINEERING_BACKLOG.md) | REQ-001～007、ENG-001～008 均 Deferred，不进入 M1.3 |

## 管理与跨 Thread 协作

遵循 [AI Collaboration Protocol V1.1](docs/engineering/AI_COLLABORATION_PROTOCOL.md)：Main 负责设计、范围、QA 与手动 commit；Work / Codex 默认禁止 git add、commit、push、tag，同一工作区单写者。Work 完成后保留未提交改动，按协议中的 Task Contract / Delivery Report 模板交接完整文件与 diff、逻辑前后变化、测试风险及 QA 检查点，然后停止写入。Main 给出 APPROVE / REQUEST CHANGES / REJECT；APPROVE 后亲自选择文件暂存、检查 staged diff、手动 commit。未经 Main QA + Main commit 不算正式交付；例外须单任务明确授权。

Git 仓库是跨 Thread 的权威事实来源，本文件是上下文入口。缺少关键上下文时停止依赖它的工作并报告，不自行补造。以下 M1.3 历史段落的本地提交授权仅适用于当时任务。

[Delivery Roadmap](docs/ROADMAP.md)维护当前获批交付范围；[项目长期管理机制 V1.1](docs/engineering/PROJECT_MANAGEMENT.md)维护两个 Backlog 的准入规则，Milestone Review 在每个里程碑结束时复盘两个待办池。Deferred 必须经明确确认才能进入实际开发范围。

开始工作先读 [AGENTS.md](AGENTS.md)、本入口、[文档索引](docs/README.md)与任务相关规格，检查 Git 分支、HEAD、工作区、暂存区、全部未跟踪文件及并发修改；如有既存改动先停止报告。遵守 [Git 工作流 V1.1](docs/engineering/GIT_WORKFLOW.md)，保留 sources/ 只读及历史冻结文档，不覆盖其他 Thread 修改。

既有记录与最新范围的差异见 [Seed 设计第 1 节](docs/architecture/M1.3_SEED_DESIGN.md#1-与既有冻结文档的差异核对)：商品维度、三状态与 PAID 主数据、时间覆盖、场景注入、高级验收延期，以及 CANCELED / CANCELLED 拼写差异均已显式记录。新增差异先报告，不自行重写冻结规则。

## Product Dictionary V2.0 交接（2026-11-16）

Main 已批准的 [50 行商品字典](docs/architecture/PRODUCT_DICTIONARY_V2.md)现已完整归档：4 类、8 品牌、16 系列；包含稳定 code、category、brand、series、name、固定模拟 CNY price 与 sales_unit。编码统一为品牌前缀加连字符与三位序号（例如 `ELE-LEN-001`），每品牌按原顺序从 001 连续编码；震旦采用 A10 / A20。sales_unit 仅用于 Seed 配置，不新增数据库列。

本轮 Task Contract 仅文档归档和本地 Conventional Commit，不 push；不实施 Seed。已有本入口与协作协议承担固定交接，不另建 ACTIVE_TASK.md。后续 Work 先读本入口、协作协议、Seed 设计、商品字典和交付清单，再按新 Task Contract 执行；M1.3 仍未实施、0/22，其余待设计及 Deferred 项保持原状态。

## D01～D11 统一设计归档（2026-11-17）

依据 M1.3-DESIGN-ARCHIVE-01，将 Main 已批准的标识、随机流、画像、F_c、商品选择、B-Lite 数量、延迟截断、Product 字段与迁移前提、独立验证和统计诊断整合至 Seed 设计。D08 已由 Main 补充确认采用商品字典的四个英文 category 编码，中文仅作显示名称；商品字典不变。

本次仅更新必要设计与交付入口文档并创建本地提交，不 push，不实施 Seed、Schema、迁移或业务代码。月订单对象键已由 M1.3-D02-KEY-ARCHIVE-02 补充冻结，唯一格式见 Seed 设计第 2.1 节；其余实现级细节见第 8 节。M1.3 仍未实施、0/22，REQ / ENG 仍全部 Deferred，归档不等于 Main 最终验收。

## M1.3 Seed 实施交付（2026-11-17）

代码提交 `7deb3135d24051e49cf950fd2ff9b0693d75580b`，基线 `4cb75392af7ca667b13b996fa4db04cb75fa86ee`，分支 main；交付文档另作本地提交，不 push。按本次正式授权执行，前文“未实施 / 0/22 / 仅归档”均保留原归档语境。冻结设计及字典未改动。

实际生成 5 区域、200 客户、50 商品、10,588 个 PAID 订单、28,169 条明细，销售额 6,678,523,300 分；独立读库与 SQL 交叉核算通过，隔离测试库全部夹具回滚。CPython 固定为已有 3.11.15，数量单值档仍消费 randint。华东季度同进度实际增长 7.2718%，不制造下降。

[交付报告](docs/testing/M1.3_DELIVERY_REPORT.md)、[验证摘要](docs/testing/M1.3_VALIDATION.json)、[统计诊断](docs/testing/M1.3_DIAGNOSTICS.json)、[执行说明](docs/development/M1.3_SEED.md)。21/22 项实施证据已提交；E04 的 Data Ready、最终里程碑验收仍由 Main 决定。REQ / ENG 继续全部 Deferred，未进入下一里程碑。

## M1.3 Data Ready 验收与收尾归档（2026-11-17）

Main 已接受 M1.3-FINAL-ACCEPTANCE-01 并批准 Data Ready：D01～D11 全部 PASS，5 区域 / 200 客户 / 50 商品 / 10,588 个 PAID 订单 / 28,169 明细，销售额 ¥66,785,233.00。客单价软目标偏差、S05 无下降和本地原始日志限制已披露并获接受，见[验收归档](docs/milestones/M1.3_ARCHIVE.md)。

E04 已按 Main 批准勾选；复盘和 REQ-001～007 / ENG-001～008 检查见[复盘第 09 章](docs/retrospectives/M1.3_RETROSPECTIVE.md#09-总结与下一步)。两池继续全部 Deferred，个人能力不自动升级。前文 21/22、Data Ready 待确认及 JSON 的 PENDING 保留为实施交付时点记录；本轮仅归档，正式关闭仍待 Main 核对。

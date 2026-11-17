# Enterprise Analytics Agent — 跨 Thread 项目入口

更新日期：2026-11-17（Asia/Shanghai）。本文件为项目交接入口；历史冻结设计、已实施功能、实施级确认项及 Deferred 长期待办分别记录。

## 当前状态与本次授权

- M1.2 数据库工程已正式关闭：Engineering READY / Learning Pending，见 [M1.2 归档](docs/milestones/M1.2_ARCHIVE.md#8-正式工程关闭2026-11-15)。学习状态不等于工程状态。
- 当前里程碑 M1.3 Seed 数据初始化：范围及 D01～D11 已批准并归档，实施未启动，交付清单 0/22。目标为可信演示数据与 Data Ready，目前未达到 Data Ready。
- 本次任务仅文档归档，不执行 Seed、迁移，不修改 Schema 或业务代码；后续 Thread 不因本文件自动获得数据库操作或代码实施授权。

## 四类记录及阅读顺序

| 类别 | 入口 | 状态 / 边界 |
| --- | --- | --- |
| 已冻结设计 | [M1.3 Seed 设计](docs/architecture/M1.3_SEED_DESIGN.md)、[精简交付清单 V1.0](docs/milestones/M1.3_DELIVERY_CHECKLIST.md)、[Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md) | 固定种子 20261115；[2024-11-01 00:00:00+08:00, 2026-11-15 20:00:00+08:00)，PAID 主数据；详细参数见设计记录 |
| 已实施功能 | [M1.2 实施说明](docs/development/M1.2_DATABASE.md)、[阶段归档](docs/milestones/M1.2_ARCHIVE.md) | 五表、Prisma、初始迁移及约束；M1.3 商品维度和 Seed 尚未实施 |
| 实施级确认项 | [Seed 设计第 8 节](docs/architecture/M1.3_SEED_DESIGN.md#8-实施级细节与确认项) | D01～D11 已归档；D02 月订单对象键已补充冻结，运行版本及随机数消费规则须在实现中固定，正式预期值待独立实测 |
| Deferred 长期待办 | [Product Backlog](docs/product/PRODUCT_BACKLOG.md)、[Engineering Backlog](docs/engineering/ENGINEERING_BACKLOG.md) | REQ-001～007、ENG-001～008 均 Deferred，不进入 M1.3 |

## 管理与跨 Thread 协作

遵循 [AI Collaboration Protocol V1.0](docs/engineering/AI_COLLABORATION_PROTOCOL.md)：Main 负责设计决策、范围批准与最终验收，Work 按 Task Contract 执行并返回 Delivery Report；Git 仓库是跨 Thread 的权威事实来源，本文件是上下文入口。缺少关键上下文时停止依赖它的工作并报告，不自行补造。

[Delivery Roadmap](docs/ROADMAP.md)维护当前获批交付范围；[项目长期管理机制 V1.1](docs/engineering/PROJECT_MANAGEMENT.md)维护两个 Backlog 的准入规则，Milestone Review 在每个里程碑结束时复盘两个待办池。Deferred 必须经明确确认才能进入实际开发范围。

开始工作先读 [AGENTS.md](AGENTS.md)、本入口、[文档索引](docs/README.md)与任务相关规格，检查 Git 分支、HEAD、工作区、暂存区及并发修改。遵守 [Git 工作流 V1.0](docs/engineering/GIT_WORKFLOW.md)，保留 sources/ 只读及历史冻结文档，不覆盖其他 Thread 修改。

既有记录与最新范围的差异见 [Seed 设计第 1 节](docs/architecture/M1.3_SEED_DESIGN.md#1-与既有冻结文档的差异核对)：商品维度、三状态与 PAID 主数据、时间覆盖、场景注入、高级验收延期，以及 CANCELED / CANCELLED 拼写差异均已显式记录。新增差异先报告，不自行重写冻结规则。

## Product Dictionary V2.0 交接（2026-11-16）

Main 已批准的 [50 行商品字典](docs/architecture/PRODUCT_DICTIONARY_V2.md)现已完整归档：4 类、8 品牌、16 系列；包含稳定 code、category、brand、series、name、固定模拟 CNY price 与 sales_unit。编码统一为品牌前缀加连字符与三位序号（例如 `ELE-LEN-001`），每品牌按原顺序从 001 连续编码；震旦采用 A10 / A20。sales_unit 仅用于 Seed 配置，不新增数据库列。

本轮 Task Contract 仅文档归档和本地 Conventional Commit，不 push；不实施 Seed。已有本入口与协作协议承担固定交接，不另建 ACTIVE_TASK.md。后续 Work 先读本入口、协作协议、Seed 设计、商品字典和交付清单，再按新 Task Contract 执行；M1.3 仍未实施、0/22，其余待设计及 Deferred 项保持原状态。

## D01～D11 统一设计归档（2026-11-17）

依据 M1.3-DESIGN-ARCHIVE-01，将 Main 已批准的标识、随机流、画像、F_c、商品选择、B-Lite 数量、延迟截断、Product 字段与迁移前提、独立验证和统计诊断整合至 Seed 设计。D08 已由 Main 补充确认采用商品字典的四个英文 category 编码，中文仅作显示名称；商品字典不变。

本次仅更新必要设计与交付入口文档并创建本地提交，不 push，不实施 Seed、Schema、迁移或业务代码。月订单对象键已由 M1.3-D02-KEY-ARCHIVE-02 补充冻结，唯一格式见 Seed 设计第 2.1 节；其余实现级细节见第 8 节。M1.3 仍未实施、0/22，REQ / ENG 仍全部 Deferred，归档不等于 Main 最终验收。

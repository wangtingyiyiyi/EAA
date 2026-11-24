# Enterprise Analytics Agent — 跨 Thread 项目入口

更新日期：2026-11-24（Asia/Shanghai）。本文件为项目交接入口；历史冻结设计、已实施功能、实施级确认项及 Deferred 长期待办分别记录。

## 当前状态与本次授权

- M1.2 数据库工程已正式关闭：Engineering READY / Learning Pending，见 [M1.2 归档](docs/milestones/M1.2_ARCHIVE.md#8-正式工程关闭2026-11-15)。学习状态不等于工程状态。
- M1.3 数据交付已由 Main 正式接受并确认 **Data Ready**，交付清单 **22/22**（含 E04）。批准、证据、已接受风险与复盘见 [验收归档](docs/milestones/M1.3_ARCHIVE.md)及[九章复盘](docs/retrospectives/M1.3_RETROSPECTIVE.md)；个人学习状态与工程状态分开记录。
- M1.3 整个里程碑暂未认定关闭；Data Ready 不授权下一阶段，也不得据此重新生成或调整正式数据。
- M1.4-02 的 Node Repository、`get_sales_metrics`、`analyze_sales_by_dimension` 及测试已由 Main 验收并提交，Task 状态 **DONE**；正式提交 `da78e7804a63997ca6f88f9197de574c76fe7836`。证据、历史冻结记录与保留项见 [Roadmap 验收记录](docs/ROADMAP.md#m14-02-accepted)。
- 当前维护动作为 Main 授权的 M1.4-02 验收、提交与保留项文档同步；保留历史冻结记录，不新增工程或数据库操作授权。
- 前次 M1.3 Data Ready Acceptance（APPROVED）仅授权当时的最小验收归档、本地文档提交及复盘 / Backlog 检查，不构成后续任务的提交授权；当前正式数据不得据此重新生成、修改或调整。

## 四类记录及阅读顺序

| 类别 | 入口 | 状态 / 边界 |
| --- | --- | --- |
| 已冻结设计 | [M1.3 Seed 设计](docs/architecture/M1.3_SEED_DESIGN.md)、[精简交付清单 V1.0](docs/milestones/M1.3_DELIVERY_CHECKLIST.md)、[Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md) | 固定种子 20261115；[2024-11-01 00:00:00+08:00, 2026-11-15 20:00:00+08:00)，PAID 主数据；详细参数见设计记录 |
| 已实施功能 | [M1.2 实施说明](docs/development/M1.2_DATABASE.md)、[阶段归档](docs/milestones/M1.2_ARCHIVE.md) | 五表、Prisma、初始迁移及约束；M1.3 商品维度与 Seed 的本轮实施证据另见交付报告 |
| 实施级确认项 | [Seed 设计第 8 节](docs/architecture/M1.3_SEED_DESIGN.md#8-实施级细节与确认项) | D01～D11 已归档；D02 月订单对象键已补充冻结，CPython 3.11.15 与随机数消费规则已固定并测试，正式独立实测已记录于 M1.3 使用说明与交付报告 |
| Deferred 长期待办 | [Product Backlog](docs/product/PRODUCT_BACKLOG.md)、[Engineering Backlog](docs/engineering/ENGINEERING_BACKLOG.md) | REQ-001～007、ENG-001～008 均 Deferred，不进入 M1.3 |
| M1.4-02 已验收交付 | [冻结设计](docs/architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)、[实施合同](docs/milestones/TC-M1.4-02-IMPLEMENT-01.md)、[验收记录](docs/ROADMAP.md#m14-02-accepted) | 两工具及测试已验收并提交 `da78e78`；设计和合同中的暂停、未验证表述保留冻结时点语境 |

## M1.4-02 交接与保留项

- QA-01～05 均已修复并独立复核通过；Node Engineer 已停写。测试结果引用既有 Node / QA 报告，本次文档同步未重跑测试或连接数据库。
- R-02=A 继续有效：shared 标准 noEmit 与 API/shared 联合内存检查通过；标准 API 独立类型检查仍因旧 shared dist 声明缺口失败，未刷新 dist。AT-17 正式数据核算、AT-18 正式执行计划继续 **NOT VERIFIED**；QA 未重跑真实数据库集成测试，真实 PostgreSQL 结果来自 Node 执行、QA 审阅的证据。
- Task DONE 只覆盖批准的 Node 七文件交付；M1.4 整体关闭仍待 Main + Chat Goal QA，HTTP / Agent / Web 及 S01/S02/S03/S05 产品端到端验收未完成。M1.4-03 的正式目标与合同仍待 Main 确认，后续任务不自动授权。

## 管理与跨 Thread 协作

协作与 QA 流程只以 [AI Collaboration Protocol V2](docs/engineering/AI_COLLABORATION_PROTOCOL.md) 为权威；Git 专属操作见 [Git 工作流](docs/engineering/GIT_WORKFLOW.md)，环境和安全硬护栏见 [AGENTS.md](AGENTS.md)。[Roadmap](docs/ROADMAP.md)维护当前里程碑状态，[项目管理机制](docs/engineering/PROJECT_MANAGEMENT.md)及两个 Backlog 维护延期工作的准入边界。历史授权不得继承，暂停任务不会自动恢复。

开始工作先在真实 Git 仓库读取上述入口和任务相关规格，核对路径、分支、HEAD、staged / unstaged / untracked 状态及并发修改。缺少关键上下文或既存改动归属不明时停止报告；不得改用 ChatGPT 项目镜像、覆盖其他 Thread 修改或改写冻结历史。

## 历史交接索引

- M1.3 商品字典与 D01～D11 冻结规格：[Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md)、[Seed 设计](docs/architecture/M1.3_SEED_DESIGN.md)。
- M1.3 实施与验证：[执行说明](docs/development/M1.3_SEED.md)、[交付报告](docs/testing/M1.3_DELIVERY_REPORT.md)、[验证摘要](docs/testing/M1.3_VALIDATION.json)、[统计诊断](docs/testing/M1.3_DIAGNOSTICS.json)。
- M1.3 Data Ready 批准、风险与 Backlog 复核：[验收归档](docs/milestones/M1.3_ARCHIVE.md)、[复盘](docs/retrospectives/M1.3_RETROSPECTIVE.md)。历史文件中的“未实施”“21/22”“PENDING”等按各自记录时点理解，不覆盖当前状态。
- M1.4 销售分析基础提交：`ef9b5201b6c539eda70a833a091cf0719a089c99`；M1.4-02 设计和合同归档提交：`80dabf4`。正式实现已由提交 `da78e78` 验收交付；当前状态和保留项见 [Roadmap 验收记录](docs/ROADMAP.md#m14-02-accepted)。

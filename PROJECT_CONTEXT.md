# Enterprise Analytics Agent — 跨 Thread 项目入口

更新日期：2026-12-08（Asia/Shanghai）。本文件为项目交接入口；历史冻结设计、已实施功能、实施级确认项及 Deferred 长期待办分别记录。

## 当前状态与本次授权

- **V1 MVP 已验收关闭。** 2026-12-08，用户按现有 MVP 范围接受以 `1e10af0` 为基线的只读复核。5189 日常问答的用户验收、Mock 回归与原始证据缺口见 [V1 最终验收](docs/milestones/V1_WEB_ACCEPTANCE.md#v1-mvp-closed)。
- M1.2 数据库工程已正式关闭：Engineering READY / Learning Pending，见 [M1.2 归档](docs/milestones/M1.2_ARCHIVE.md#8-正式工程关闭2026-11-15)。学习状态不等于工程状态。
- M1.3 数据交付已由 Main 正式接受并确认 **Data Ready**，交付清单 **22/22**（含 E04）。批准、证据、已接受风险与复盘见 [验收归档](docs/milestones/M1.3_ARCHIVE.md)及[九章复盘](docs/retrospectives/M1.3_RETROSPECTIVE.md)；个人学习状态与工程状态分开记录。
- M1.3 整个里程碑暂未认定关闭；Data Ready 不授权下一阶段，也不得据此重新生成或调整正式数据。
- [M1.4 Goal QA](docs/ROADMAP.md#m14-goal-qa-closed)已通过，用户确认按销售分析主链路关闭。四个必做场景、AT-17/18 与 S05 真实双工具均已通过。
- M1.4-02 的 Node Repository、`get_sales_metrics`、`analyze_sales_by_dimension` 及测试已由 Main 验收并提交，Task 状态 **DONE**；正式提交 `da78e7804a63997ca6f88f9197de574c76fe7836`。证据、历史冻结记录与保留项见 [Roadmap 验收记录](docs/ROADMAP.md#m14-02-accepted)。
- M1.4-03 内部销售 HTTP 入口、销售测试独立目录和 TypeScript 构建链修复已由 Main 验收并提交，Task **DONE**；正式提交 `74d5c4ca10c0531243af589d7bddb77f86b7ba62`，见 [验收记录](docs/ROADMAP.md#m14-03-accepted)。
- [AGENT-S01-A-01 最终验收](docs/milestones/AGENT_S01_A_01_ACCEPTANCE.md)已由 Main 接受，Task **DONE**，工程提交 `fbdb336f3c989059b6a7c0f4f36d01889c21455a`。最终固定十月真实 E2E 的 EV-01～18 全部 PASS，该次验收的正式 Ledger 为 V3 r39。
- [S01 Web 问答入口](docs/milestones/S01_WEB_ACCEPTANCE.md)已由 Main 验收，`e86458c` 已推送至 `origin/main`。固定十月页面显示已支付销售额 **¥2,483,540.00** 和 **369 笔订单**，同一 Run 扣账 **2M/1T**，验收完结时正式 Ledger 为 **V5 r57**。
- V1 的 S01、S02、S03、S05 均已交付。Main 已验收 S05 增长纠偏用例，`25aa10b` 已推送至 `origin/main`。真实结果为 **¥987,110.00** 对 **¥920,195.00**，增长 **+7.27%**，跳过拆解，独立 Ledger **r7** 实扣 **2M/1T**。[V1 Web 验收归档](docs/milestones/V1_WEB_ACCEPTANCE.md)
- [S05 真实下降分支](docs/milestones/V1_WEB_ACCEPTANCE.md#s05-real-decline-accepted)已验收。历史基准下华东 **¥849,143.00** 对 **¥1,006,444.00**，下降 **−15.63%**，同一 Run 执行季度比较和客户拆解，独立 Ledger **r12** 实扣 **3M/2T**。
- `/example` 共 52 道题（9 道已支持、43 道待支持）。应用外壳固定，示例清单、问答双栏及组件预览在业务内容区内滚动。`93d8b6f` 和 `84d3d6a` 均已验收并推送至 `origin/main`。待支持题仅供未来能力参考，未列入下一步实施计划。[Web 验收记录](docs/milestones/V1_WEB_ACCEPTANCE.md#v1-web-examples-and-scroll)
- AC-08/09 已通过真实 Web 验收并推送 `3eec47f`。通过轮的 Trace 终态为 `run.cancelled`，独立账本 **r7** 实扣 **2M/1T**，三轮历史证据均保留。[主动停止验收](docs/milestones/V1_WEB_ACCEPTANCE.md#ac-08-09-accepted)
- 近期 Web 更新均已验收并推送。服务诊断集中到 `/sys`（`a2cb459`），演示数据提醒和销售总监头像移至工作台页头（`5485c9c`），`/example` 改为左右布局并补充 **EXAMPLE QUESTIONS** 标题（`ced268e`）。[Web 交付记录](docs/milestones/V1_WEB_ACCEPTANCE.md#v1-web-examples-and-scroll)
- [AC-P02 基础语义追问](docs/milestones/V1_WEB_ACCEPTANCE.md#ac-p02-accepted)已通过真实 Web 验收，工程提交 `0d16e4c` 已推送至 `origin/main`。首题刷新恢复后，「那上月呢？」复用已支付销售额指标并重新取数，独立账本 **r14** 实扣 **4M/2T**。
- [经营概览](docs/milestones/V1_WEB_ACCEPTANCE.md#overview-web-accepted)已验收，工程提交 `35f7722` 已推送至 `origin/main`。`/` 展示本月销售额、订单数、同进度环比及五区明细，`/chat` 和原对话地址继续可用。首轮正式库只读取数、保存响应回放及完整应用 Mock 回归均通过。
- [问答恢复闪字修复](docs/milestones/V1_WEB_ACCEPTANCE.md#chat-restore-accepted)已验收，工程提交 `fb57ee2` 已推送至 `origin/main`。对话恢复满 250 毫秒仍未完成才显示骨架。用户在 5173 从经营概览、问题示例和服务诊断进入 `/chat`，三个入口均无恢复文字闪现。
- 前次 M1.3 Data Ready Acceptance（APPROVED）仅授权当时的最小验收归档、本地文档提交及复盘 / Backlog 检查，不构成后续任务的提交授权；当前正式数据不得据此重新生成、修改或调整。

## 四类记录及阅读顺序

| 类别 | 入口 | 状态 / 边界 |
| --- | --- | --- |
| 已冻结设计 | [M1.3 Seed 设计](docs/architecture/M1.3_SEED_DESIGN.md)、[精简交付清单 V1.0](docs/milestones/M1.3_DELIVERY_CHECKLIST.md)、[Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md) | 固定种子 20261115；[2024-11-01 00:00:00+08:00, 2026-11-15 20:00:00+08:00)，PAID 主数据；详细参数见设计记录 |
| 已实施功能 | [M1.2 实施说明](docs/development/M1.2_DATABASE.md)、[阶段归档](docs/milestones/M1.2_ARCHIVE.md) | 五表、Prisma、初始迁移及约束；M1.3 商品维度与 Seed 的本轮实施证据另见交付报告 |
| 实施级确认项 | [Seed 设计第 8 节](docs/architecture/M1.3_SEED_DESIGN.md#8-实施级细节与确认项) | D01～D11 已归档；D02 月订单对象键已补充冻结，CPython 3.11.15 与随机数消费规则已固定并测试，正式独立实测已记录于 M1.3 使用说明与交付报告 |
| Deferred 长期待办 | [Product Backlog](docs/product/PRODUCT_BACKLOG.md)、[Engineering Backlog](docs/engineering/ENGINEERING_BACKLOG.md) | REQ-001～007、ENG-001～008 均 Deferred，不进入 M1.3 |
| M1.4-02 已验收交付 | [冻结设计](docs/architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)、[实施合同](docs/milestones/TC-M1.4-02-IMPLEMENT-01.md)、[验收记录](docs/ROADMAP.md#m14-02-accepted) | 两工具及测试已验收并提交 `da78e78`；设计和合同中的暂停、未验证表述保留冻结时点语境 |
| M1.4-03 已验收交付 | [验收记录](docs/ROADMAP.md#m14-03-accepted) | 固定内部 HTTP 入口、测试目录及标准类型检查交付 `74d5c4c`；R-02 已解决；历史保留项见 [AT-17/18 正式验收](docs/ROADMAP.md#m14-at17-at18-accepted) |
| 真实 Agent S01-A | [验收归档](docs/milestones/AGENT_S01_A_01_ACCEPTANCE.md)、[冻结实施规范 V1.0](docs/milestones/AGENT_S01_IMPLEMENTATION_SPEC.md) | Task **DONE**，`fbdb336`；V1.0 冻结时确认 118+6 决策，历史基线为 `579530d`（仓库）和 `74d5c4c`（Node 业务） |
| S01 Web 问答 | [S01 Web 验收归档](docs/milestones/S01_WEB_ACCEPTANCE.md) | 固定十月真实浏览器验收通过，`e86458c` 已推送，Trace 与 Ledger 按同一 Run 核对 |
| V1 四个必做场景 | [V1 Web 验收归档](docs/milestones/V1_WEB_ACCEPTANCE.md) | 固定真实用例覆盖 S01、S02、S03、S05，S05 的增长纠偏与下降后客户拆解均已通过真实 Web 验收 |

## M1.4 当前交接与保留项

- M1.4-02 的 QA-01～05 已关闭；M1.4-03 的 QA-01～04 经修复及独立复审全部关闭。最终目录和类型修订由原 QA Engineer 于 2026-11-24 19:32 完成独立审查，结论 PASS，API 63/63。
- **R-02 已解决。** API 标准 build/typecheck 显式先构建 shared；标准 API 与根 `pnpm typecheck` 实际 PASS，缺失及陈旧声明恢复也经独立验证。M1.4-02 冻结时的 R-02=A 和独立 API FAIL 保留为历史事实，不再代表当前检查结果。
- **AT-17、AT-18 正式库只读验收均已通过。** 分别完成全覆盖独立核算与固定 SELECT 执行计划审计，历史记录保留原时点状态。[验收证据](docs/ROADMAP.md#m14-at17-at18-accepted)
- 七个销售单测已统一到 `apps/api/tests/sales/`；业务模块保留在 `apps/api/src/sales/`，生产编译不包含测试，类型检查覆盖业务与测试。
- AC-P02 与经营概览的隔离验收均已结束。5173 日常问答继续使用原会话和账本。
- S01-A 的阶段 A～D、REV-02/05/08 证据、Ledger V3 r39 及历史 Trace 索引见[最终验收归档](docs/milestones/AGENT_S01_A_01_ACCEPTANCE.md)。Web 验收的后续账本与证据见[S01 Web 验收归档](docs/milestones/S01_WEB_ACCEPTANCE.md)。

## 管理与跨 Thread 协作

协作与 QA 流程只以 [AI 协作协议 V3](docs/engineering/AI_COLLABORATION_PROTOCOL.md) 为权威；Git 专属操作见 [Git 工作流](docs/engineering/GIT_WORKFLOW.md)，环境和安全硬护栏见 [AGENTS.md](AGENTS.md)。[Roadmap](docs/ROADMAP.md)维护当前里程碑状态，[项目管理机制](docs/engineering/PROJECT_MANAGEMENT.md)及两个 Backlog 维护延期工作的准入边界。历史授权不得继承，暂停任务不会自动恢复。

开始工作先在真实 Git 仓库读取上述入口和任务相关规格，核对路径、分支、HEAD、staged / unstaged / untracked 状态及并发修改。缺少关键上下文或既存改动归属不明时停止报告；不得改用 ChatGPT 项目镜像、覆盖其他 Thread 修改或改写冻结历史。

## 历史交接索引

- M1.3 商品字典与 D01～D11 冻结规格：[Product Dictionary V2.0](docs/architecture/PRODUCT_DICTIONARY_V2.md)、[Seed 设计](docs/architecture/M1.3_SEED_DESIGN.md)。
- M1.3 实施与验证：[执行说明](docs/development/M1.3_SEED.md)、[交付报告](docs/testing/M1.3_DELIVERY_REPORT.md)、[验证摘要](docs/testing/M1.3_VALIDATION.json)、[统计诊断](docs/testing/M1.3_DIAGNOSTICS.json)。
- M1.3 Data Ready 批准、风险与 Backlog 复核：[验收归档](docs/milestones/M1.3_ARCHIVE.md)、[复盘](docs/retrospectives/M1.3_RETROSPECTIVE.md)。历史文件中的“未实施”“21/22”“PENDING”等按各自记录时点理解，不覆盖当前状态。
- M1.4 销售分析基础提交：`ef9b5201b6c539eda70a833a091cf0719a089c99`；M1.4-02 设计和合同归档提交：`80dabf4`。正式实现已由提交 `da78e78` 验收交付；当前状态和保留项见 [Roadmap 验收记录](docs/ROADMAP.md#m14-02-accepted)。

- M1.4-03 验收及正式提交：`74d5c4ca10c0531243af589d7bddb77f86b7ba62`；[当前记录](docs/ROADMAP.md#m14-03-accepted)登记独立 QA、测试迁移与 R-02 解决结果，旧冻结正文保留。

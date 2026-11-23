# 项目管理机制 V1.1

归档日期：2026-11-16（Asia/Shanghai）。状态：**已批准、已归档**。

依据：用户本次提供的“项目级长期管理规则 V1.1（待归档）”及正式归档授权。管理机制采用以下三个逻辑部分，不新增复杂的任务拆解体系。
V1.1 的批准与归档是本项目管理机制的历史事实；后续协作协议升级到 V2 不表示本机制重新获批，也不改变下列三个逻辑部分。

| 逻辑部分 | 仓库入口 | 记录内容 |
| --- | --- | --- |
| Delivery Roadmap | [docs/ROADMAP.md](../ROADMAP.md) | 当前获批里程碑、范围和交付状态 |
| Product Backlog | [Product Backlog](../product/PRODUCT_BACKLOG.md) | REQ 编号、需求背景、已具备基础、缺口、触发条件、验收标准 |
| Engineering Backlog | [Engineering Backlog](ENGINEERING_BACKLOG.md) | ENG 编号、工程能力、设计记录、实施阶段、触发条件、验收标准 |

## 维护与范围准入

Milestone Review：每个里程碑结束时复盘 Product Backlog 与 Engineering Backlog，同时检查两个待办池。只有经过明确确认，Deferred 任务才能进入实际开发范围；触发条件出现本身不等于获得实施授权。登记、讨论或具备数据库字段不表示需求已实现。

本次 [M1.3 精简清单 V1.0](../milestones/M1.3_DELIVERY_CHECKLIST.md)作为实施和验收依据。REQ-001～007 与 ENG-001～008 统一 Deferred，不进入 M1.3。基础事务保护、基本环境校验和核心单元测试仍在 M1.3 范围内；高级工程验证体系推迟实施。

## 记录完整性与版本衔接

本批批准正文只给出了各条目的名称、当前缺口或工程能力与 Deferred 状态。未提供的逐项触发条件、验收标准或实施阶段，明确标记“待明确确认”，不以归档整理自行增加冻结需求。后续入选里程碑时再补齐适用范围与验收依据。

保留已冻结业务数据规则及历史文档，范围调整通过新版清单和 Roadmap 记录，不静默覆盖原文。设计批准、实现、验证、用户验收和学习状态分别记录；本次归档不代表 M1.3 完成。

本机制不替代 [AI Collaboration Protocol V2](AI_COLLABORATION_PROTOCOL.md)、[Git 工作流 V1.1](GIT_WORKFLOW.md)或[里程碑复盘规范 V1.0](RETROSPECTIVE_STANDARD.md)。V2 是现行 Task 授权、协作与 QA 流程的权威来源；Git 工作流只负责 Git 专属操作规则。复盘时继续检查两个 Backlog，Deferred 仍须 Main 明确授权才能实施；本段不增加新的审批、任务文档或交付流程。

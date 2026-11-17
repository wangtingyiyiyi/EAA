# Product Backlog

归档日期：2026-11-16（Asia/Shanghai）。首批条目 REQ-001～007 按用户本次批准正文归档，统一 **Deferred，不进入 M1.3**。

维护依据：[项目管理机制 V1.1](../engineering/PROJECT_MANAGEMENT.md)。当前交付范围见 [Delivery Roadmap](../ROADMAP.md)和 [M1.3 清单](../milestones/M1.3_DELIVERY_CHECKLIST.md)。以下基础信息引用现有仓库或本次批准范围，计划与已实现分别表述。

| ID | 未来需求 / 背景 | 已具备基础 | 当前未覆盖范围 / 缺口 | 状态 |
| --- | --- | --- | --- | --- |
| REQ-001 | 多订单状态与取消订单分析 | M1.2 Schema 支持 PENDING_PAYMENT、PAID、CANCELLED | 主演示数据没有 CANCELED（批准正文用词；数据库编码为 CANCELLED），M1.3 正式演示数据仅 PAID；状态分析未交付 | Deferred |
| REQ-002 | 退款与净销售额分析 | 当前冻结销售额为有效已支付订单口径 | 尚无退款数据及收入调整规则 | Deferred |
| REQ-003 | 多维商品分析 | M1.3 已完成 category、brand、series 字段及 50 商品初始化 | 尚未完整提供品类、品牌、系列分析能力；新增字段不等于完整分析功能 | Deferred |
| REQ-004 | 客户分层与行为分析 | M1.3 已生成客户画像配置并按冻结配额初始化；画像不是客户表字段 | 客户画像目前主要服务 Seed，未交付客户分层与行为分析 | Deferred |
| REQ-005 | 自定义时间范围及更多同比分析 | 已冻结支付时间和同进度比较规则 | V1 以固定演示场景为主，未交付更多时间分析能力 | Deferred |
| REQ-006 | 数据导入及增量更新 | M1.3 已完成空库一次性演示初始化 | 数据导入及增量更新未交付 | Deferred |
| REQ-007 | 多用户及 RBAC 权限 | V1 采用固定演示账号与服务端可信身份上下文的产品基线 | V1 不实施完整权限体系；未交付多用户及 RBAC | Deferred |

## 触发条件与验收标准

REQ-001、REQ-002、REQ-003、REQ-004、REQ-005、REQ-006、REQ-007 的逐项业务触发条件与验收标准：**待明确确认，当前批准正文未提供**。不能将本表的背景或基础扩写为获批实施规格。

每次里程碑复盘检查本表。只有经明确确认，条目才能进入实际开发范围；确认时记录目标里程碑、触发背景、适用规格与验收标准。本次没有任何 REQ 转为实施中或完成。

## M1.3 Milestone Review（2026-11-17）

Main 已接受 Data Ready；按授权逐项复核 REQ-001～007，全部继续 **Deferred**，没有纳入下一阶段或标记实现完成。上表仅更新已具备基础，不把字段 / Seed 配置等同完整产品能力。逐项结果见[复盘第 09 章](../retrospectives/M1.3_RETROSPECTIVE.md#09-总结与下一步)，接受边界见[验收归档](../milestones/M1.3_ARCHIVE.md)。逐项触发条件与验收标准仍待 Main 明确。

# ADR-002：冻结精简五表数据库与受控业务查询设计

项目：Enterprise Analytics Agent。版本：M0.3 V1.0。日期：2026-11-11（Asia/Shanghai）。

**状态：已接受，设计已冻结。** 用户已批准 M0.3 最终设计验收；本状态不表示 migration、数据库、seed、Prisma 或 Node 工具已实现，也不表示集成/性能/产品测试通过。本记录承接 [ADR-001](ADR-001-v1-scope.md)与 [M0.2](../architecture/BUSINESS_DATA_MODEL.md)。

## 依据与背景

来源见[文档索引](../README.md) E16～E21。可读取原会话的五轮用户确认，详细助手正文仍不可展开；本次请求直接授权完成数据库、ER、索引/查询和 ADR 归档。字段字典中的精简列集、字符串长度、精度与确定性展示细则是本次落档规格，不冒称历史正文逐字复原；具体配置字面值仍须落定。

V1 只需可靠支持 S01/S02/S03/S05，使用固定演示数据呈现真实查询和多步骤分析。需要精确金额、稳定历史归属和可复现时间口径，同时控制写入复杂度和模型的数据访问权限。M0.1/M0.2 原文保留为历史设计基线，当前进度以新索引及里程碑为准。

## 决策

| 编号 | 冻结内容 | 后果与责任 |
| --- | --- | --- |
| DB-01 | PostgreSQL 五表 regions/customers/products/sales_orders/sales_order_items；统一 BIGINT 自增 PK；订单另设唯一 order_no | JSON 标识不能直接传 BigInt，也不能转不安全 Number；外部编号不代替主键 |
| DB-02 | 五条必填 FK，区域分别关联客户与交易订单；订单保存 region_id 快照 | 不用客户当前区域重算历史订单；完整图见 ER 文档 |
| DB-03 | 外键 ON DELETE RESTRICT / ON UPDATE NO ACTION，不级联删改交易 | 删除有引用维度/订单会被拒绝，需显式维护而非隐式清理 |
| DB-04 | 三状态 UNPAID/PAID/CANCELLED；只统计 PAID，以 paid_at 归期；无支付后退款 | CHECK 保证行内状态/支付时间，业务事务保证合法迁移和支付后不可随意修改 |
| DB-05 | CNY NUMERIC(12,2)；明细 quantity×unit_price=item_amount；订单 total_amount=全部明细之和；每单至少一条明细 | 行内等式可 CHECK；跨行合计/非空明细由事务化业务校验与 seed 独立验证，不虚构 CHECK 能力 |
| DB-06 | TIMESTAMPTZ(3)，Asia/Shanghai 业务边界，左闭右开；固定分析参考时间及 demo_as_of 配置 | 不依赖服务器时区或运行当天；TIMESTAMPTZ 不存时区名称，DTO 明示时区 |
| DB-07 | 未完成月/季度默认同进度；上期过短截断并提示；覆盖不足区别于零销售 | 不自动外推，不把截断窗口标为严格等长；固定配置字面值尚待数据集清单落定 |
| DB-08 | 仅 paid_at 与 (region_id,paid_at) 的 PAID 部分索引，加五个关联索引及 PK/UNIQUE 索引 | 不预加宽索引/汇总层；命中及性能须以真实计划验证 |
| DB-09 | Node 维护 Prisma 与受控参数化 SQL；模型/Python 经白名单工具访问，无任意 SQL/数据库凭据 | 服务端上下文授权、参数校验、覆盖校验与 DTO 转换不可交给模型 |
| DB-10 | Prisma BigInt/Decimal 映射，JSON ID/计数与金额字符串；关系显式 Restrict/NoAction | 不丢失大整数或金额精度；CHECK/部分索引按锁定版本能力用审阅 SQL migration 补足 |

完整字段、精度、约束责任与 Prisma 映射以 [DATABASE_DESIGN](../architecture/DATABASE_DESIGN.md)为准；[ER_DIAGRAM](../architecture/ER_DIAGRAM.md)呈现五条关系；[QUERY_AND_INDEX_DESIGN](../architecture/QUERY_AND_INDEX_DESIGN.md)记录查询路径、SQL 模板、索引名称与 DTO/计算规则。三个专题文档共同约束后续实现，不能只实现 ORM 模型而漏掉数据库约束。

## 备选方案与取舍

以下为本次归档的方案比较，**不是已读取到的原会话逐字理由**。

- UUID 主键或直接以 order_no 为 PK：统一 BIGINT 更适合精简关联，order_no 单独唯一，允许业务编号规则独立演进；代价是客户端需正确处理 BigInt。
- 从客户当前区域推导全部订单区域：字段更少但可能改写历史，选择订单区域快照；代价是创建时须检查客户/订单归属一致。
- 浮点金额或仅存订单汇总：不能满足金额精度与商品拆解；选择 Decimal 和订单/明细双层金额，接受事务化一致性维护责任。
- 只靠 CHECK/FK 保证全部业务不变量：无法直接保证跨行 SUM 和父订单至少一个子行，也不能证明历史迁移；选择事务校验加独立 seed 检查，当前不扩展触发器体系。
- 外键级联删除：易破坏交易事实；选择 RESTRICT/NO ACTION，支付后普通修改被业务服务拒绝。
- 任意 Text-to-SQL 或 Python 直接访问数据库：扩大权限与不可控查询面；选择 Node 白名单业务工具，保留多步骤 Agent 的工具选择能力。
- 大量预建组合索引、分区或物化汇总：当前目标数据规模和四场景不足以证明必要；先冻结精简索引，之后按真实计划与性能证据变更。

## 完成定义与剩余工作

本次已完成：四份 M0.3 文档归档，更新索引、来源和里程碑，静态核对字段、精度、五条 ER/FK 关系与索引口径。M0.1/M0.2 原文及证据缺口保留。

仍未完成：建库/迁移、实际 Prisma schema 和生成客户端、固定 demo_as_of/种子/覆盖配置、数据生成、事务校验、时间函数、Node 工具与 DTO、独立 seed 验证、数据库查询/计划验证、并发/集成/性能/产品测试。设计通过不构成其中任何一项的执行证据。

没有可核实的下一里程碑编号/工期，后续仅列实施交接，不擅自宣布新阶段完成。改变冻结规则须按文档索引的变更规范记录原决策、理由、影响及明确确认；补得历史正文时保留差异说明。

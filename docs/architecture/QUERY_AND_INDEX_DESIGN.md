# M0.3 V1.0 查询与索引设计

归档日期：2026-11-11（Asia/Shanghai）。**设计已冻结；SQL 未在实际数据库执行，索引未创建，性能未测量。** 依据见 [数据库设计](DATABASE_DESIGN.md)和[文档索引](../README.md) E16～E21。

## 1. 统一查询口径与受控架构

React → Node 服务端（身份、分析上下文、参数校验）→ Agent/Python 编排 → 白名单 Node 业务工具 → PostgreSQL。工具结果返回编排层，模型仅选择工具与解释有证据的结果；数据库连接、Prisma、受审查 SQL 与凭据集中在 Node 数据访问层。Python 可做确定性分析，不持有数据库凭据、不任意直连库；LLM 与浏览器均不能提交任意 SQL 或直接访问数据库。

Node 每次调用校验服务端可信身份、权限范围、analysis_id、固定参考时间、时间窗口、region_id、枚举维度与结果上限。V1 演示销售总监可查全公司，不以模型传入的角色/region 参数作为授权。工具只读；写入/seed 与查询工具分离。

使用 Prisma 普通查询/聚合或开发者维护的参数化 SQL。固定表/列/排序白名单，所有值绑定参数；禁止把模型给出的表名、SQL、ORDER BY 片段直接拼接，不使用不安全 raw 接口。必要 raw 查询仅走可信模板，状态常量 `status = 'PAID'` 写在模板内，使其与部分索引谓词一致。工具名与 DTO 字段为本次设计接口，尚无实现。

推荐的精简工具面：`get_sales_summary`、`compare_sales`、`rank_regions`、`breakdown_sales`（dimension 仅 customer/product）。S05 复用这些工具，不能把一切封装为一个固定结论接口来替代多工具决策证据。比较/贡献计算在服务端 Decimal 计算，Python 若参与也只能接收精确十进制字符串并做确定性计算。

### 查询前提与结果边界

- 销售额 = PAID 订单的 total_amount；按 paid_at 过滤，窗口 `[start,end)`。全部筛选和时间窗口来自可信上下文或经校验参数。
- Node 先按 Asia/Shanghai 计算边界，再绑定 TIMESTAMPTZ 参数；避免在 paid_at 上套函数使普通 B-tree 难以利用。
- 数据覆盖须由数据集清单确认。成功、覆盖完整且无匹配订单时金额为 0、订单数为 0，并保留 no_matching_orders；覆盖不足、查询失败和超时不能改成零销售。
- 一次分析及其多步骤复用 analysis_as_of；demo 模式固定 demo_as_of，无配置不允许静默使用当前时间。
- DTO 按数据库设计第 7 节：BigInt/计数与 Decimal 都作为字符串；时间为带偏移/Z 的 ISO 8601，附时区、窗口、数据集、指标版本与证据。平均值/率用 Decimal，展示端最终舍入。

## 2. 四场景查询路径

| 场景 | 路径 | 度量与分支 |
| --- | --- | --- |
| S01 销售额 | get_sales_summary → sales_orders；可按 region_id 筛选 | SUM(total_amount)、COUNT(*)；不关联明细 |
| S02 环比 | compare_sales → 两个已解析窗口的订单聚合 → Decimal 确定性比较 | 变化额/变化率、窗口、截断和覆盖提示；同一参考时间 |
| S03 区域排名 | rank_regions → 先聚合 paid 订单 → regions LEFT JOIN 聚合 | 保留零销售区域；按金额排序，平局相同名次 |
| S05 华东下降分析 | 服务端将华东名称解析为唯一 region_id → compare_sales → 依据结果选择 get_sales_summary / breakdown_sales | 先核实下降；客户按订单金额，商品按明细金额；连续调用不同工具并记录分支 |

### 2.1 S01：销售汇总模板

以下所有 SQL 为受控参数化设计模板，`$n` 是绑定参数，不是拼接字符串。全公司与单区域使用两个固定模板，避免 `($3 IS NULL OR region_id=$3)` 降低计划清晰度。

```sql
-- 全公司：$1=start，$2=end；由 Node 保证 start < end 且覆盖完整。
SELECT COALESCE(SUM(o.total_amount), 0::numeric) AS sales_amount,
       COUNT(*) AS order_count
FROM sales_orders AS o
WHERE o.status = 'PAID'
  AND o.paid_at >= $1::timestamptz
  AND o.paid_at <  $2::timestamptz;

-- 单区域：$3=经校验的 region_id。
SELECT COALESCE(SUM(o.total_amount), 0::numeric) AS sales_amount,
       COUNT(*) AS order_count
FROM sales_orders AS o
WHERE o.status = 'PAID'
  AND o.region_id = $3::bigint
  AND o.paid_at >= $1::timestamptz
  AND o.paid_at <  $2::timestamptz;
```

客单价 = sales_amount / order_count，分母为零时为 null，不输出除零结果。平均金额最终 half-up 到两位，金额总额保持分精度。

### 2.2 S02：环比

先按数据库设计第 6 节生成本期与上期窗口，调用上述订单聚合模板。两个窗口应在同一一致性读快照中读取；未来真实并发写入时使用适当事务快照（例如只读 REPEATABLE READ），不能默认两次独立查询天然一致。演示 seed 数据发布后作为固定数据集只读。

设本期 C、上期 P：变化额 Δ=C−P；P>0 时变化率=Δ/P×100%；P=0 时率为 null，附“两期均为零”或“上期为零、本期有销售”。未完成月份/季度默认同进度；上期长度不足时截断并明示实际时长。覆盖不足先报覆盖状态，不能使用 COALESCE 掩盖。

完整周期不强制等天数；同进度按相同已过自然日数和日内时间，绝不默认拿本期未完成窗口对上期整期。跨年、闰日、月长、季度长短和终点排除列入实施用例，当前未运行。

### 2.3 S03：保留零销售区域

```sql
WITH region_sales AS (
  SELECT o.region_id, SUM(o.total_amount) AS sales_amount,
         COUNT(*) AS order_count
  FROM sales_orders AS o
  WHERE o.status = 'PAID'
    AND o.paid_at >= $1::timestamptz
    AND o.paid_at <  $2::timestamptz
  GROUP BY o.region_id
), all_regions AS (
  SELECT r.id AS region_id, r.name AS region_name,
         COALESCE(s.sales_amount, 0::numeric) AS sales_amount,
         COALESCE(s.order_count, 0::bigint) AS order_count
  FROM regions AS r
  LEFT JOIN region_sales AS s ON s.region_id = r.id
)
SELECT region_id, region_name, sales_amount, order_count,
       DENSE_RANK() OVER (ORDER BY sales_amount ASC) AS sales_rank
FROM all_regions
ORDER BY sales_amount ASC, region_id ASC;
```

该模板用于“最低”排名；“最高”使用独立白名单 DESC 模板。DENSE_RANK 对相同金额同名次，region_id 仅稳定显示顺序，不打破业务并列；问“最低”返回所有并列最低区域，不仅 LIMIT 1。LEFT JOIN 后不能在外层 WHERE 加订单过滤而丢掉零销售区域。各区域销售额之和必须等于同窗口全公司汇总。

### 2.4 S05：下降前提与客户/商品拆解

1. compare_sales 固定华东 region_id、两侧窗口及参考时间，校验覆盖/可比性。若无下降，纠正前提并停止下降归因；无数据/覆盖不足/错误返回对应状态。
2. 有下降时依据订单数、客单价或中间结果选择后续工具；至少连续调用两种不同工具。客户集中变化可选客户拆解，商品结构变化可选商品拆解，也可继续另一维度验证；不预写固定因果结论。
3. 结果引用实际工具证据与窗口，描述金额变化贡献及局限；自然周期截断时明确可比性限制，不把合成数据或相关性当作真实因果证明。

两种拆解模板如下，各在本期与对比期的一致读快照运行：

```sql
-- 客户：按订单粒度聚合；$1/$2=窗口，$3=华东 region_id。
SELECT o.customer_id, c.name AS customer_name,
       SUM(o.total_amount) AS sales_amount, COUNT(*) AS order_count
FROM sales_orders AS o
JOIN customers AS c ON c.id = o.customer_id
WHERE o.status = 'PAID' AND o.region_id = $3::bigint
  AND o.paid_at >= $1::timestamptz AND o.paid_at < $2::timestamptz
GROUP BY o.customer_id, c.name;

-- 商品：沿过滤后的订单关联明细；金额取明细而非整单。
SELECT i.product_id, p.name AS product_name,
       SUM(i.item_amount) AS sales_amount,
       SUM(i.quantity::bigint) AS quantity,
       COUNT(DISTINCT o.id) AS order_count
FROM sales_orders AS o
JOIN sales_order_items AS i ON i.order_id = o.id
JOIN products AS p ON p.id = i.product_id
WHERE o.status = 'PAID' AND o.region_id = $3::bigint
  AND o.paid_at >= $1::timestamptz AND o.paid_at < $2::timestamptz
GROUP BY i.product_id, p.name;
```

两期结果按客户/商品 ID 的并集对齐，缺失侧补零，不能 INNER JOIN 丢掉完全流失或新增的维度。先计算完整结果后再取 Top N，返回 remaining_amount/remaining_delta 作为其余项，不能先 LIMIT 再冒充完整变化总额。DTO 中商品数量等大整数也以字符串传输。

定义维度变化 Δi=Ci−Pi；区域变化 Δ=C−P。下降时 D=P−C>0，单项下降贡献 Di=Pi−Ci，贡献率 Di/D×100%。改善项为负贡献，部分下降项贡献可超过 100%，不得裁剪到 0～100%。Δ=0 时贡献率未定义。两位百分数只用于展示，原始金额精确到分。

同一维度完整 ΣΔi=Δ；客户视角和商品视角分别解释同一变化，**不能把两个视角的贡献再相加**。商品订单数存在跨商品重复，不可相加充当区域总订单数。单纯订单数下降或某客户减少不能证明真实经营原因。

## 3. 精简索引清单

### 3.1 主键与唯一键（数据库自动提供对应唯一索引）

五表 `PRIMARY KEY(id)`；`regions UNIQUE(name)`；`sales_orders UNIQUE(order_no)`。不重复手工创建同列普通索引，不把重复客户/商品名称设为唯一。

### 3.2 已支付时间部分索引

```sql
CREATE INDEX idx_sales_orders_paid_at_paid
    ON sales_orders (paid_at)
    WHERE status = 'PAID';

CREATE INDEX idx_sales_orders_region_paid_at_paid
    ON sales_orders (region_id, paid_at)
    WHERE status = 'PAID';
```

第一条服务全公司支付窗口，第二条服务区域等值 + 支付时间范围（尤其 S05）。以固定 `status='PAID'` 谓词配合受控模板；不是普通全量 status 索引。复合索引 region_id 在前，不能据此假定它可替代全公司 paid_at 索引。

### 3.3 关联索引

PostgreSQL 不因声明外键就自动为子表创建这些普通索引，实施 migration 时须显式建立：

```sql
CREATE INDEX idx_customers_region_id ON customers (region_id);
CREATE INDEX idx_sales_orders_customer_id ON sales_orders (customer_id);
CREATE INDEX idx_sales_orders_region_id ON sales_orders (region_id);
CREATE INDEX idx_sales_order_items_order_id ON sales_order_items (order_id);
CREATE INDEX idx_sales_order_items_product_id ON sales_order_items (product_id);
```

全量 sales_orders(region_id) 与 paid 部分复合索引用途不同：前者覆盖所有状态的引用检查和关联，后者只包含 PAID；不能因为都有 region_id 就删除全量关联索引。order_id 索引用于订单→明细连接；product_id 索引用于商品引用和关联。父表连接使用已有主键索引。

不为约 6,000 订单目标预先增加 status 单列、created_at、金额、覆盖 INCLUDE 或多维宽索引，不建物化视图/分区。新增索引须有真实查询与计划证据；当前无性能 SLA，也无索引命中或耗时声明。

## 4. Prisma 与迁移交接

列类型与 snake_case 映射见数据库设计第 7 节；普通关联索引对应 `@@index`，唯一键对应 `@unique`，显式保留映射名称。关系以 `Restrict/NoAction` 声明，避免 ORM 默认级联。

部分索引谓词、CHECK、自增行为与时间精度必须核对锁定的 Prisma/PostgreSQL 版本和实际迁移 SQL；无法完整表达时使用审阅过的 SQL migration。不得以无谓词 `@@index([paidAt])` 或 `@@index([regionId, paidAt])` 冒充已支付部分索引。避免 schema 同步操作删除手工管理的约束/索引；迁移后核验系统目录。这里没有生成或执行 migration。

## 5. 后续验证与证据（全部未执行）

| 验证类别 | 需要证明的行为 |
| --- | --- |
| 数据质量 | 全状态非空明细、金额逐行/逐单一致、五条 FK、创建时区域一致、三状态时间匹配 |
| 聚合守恒 | 总额=区域和=客户和=商品明细和；join 不重复订单总额 |
| 时间 | 上海边界、跨月/年/季度/闰日、同进度截断、paid_at=end 不计入 |
| 结果边界 | 上期零、两期零、零销售区域、并列、单侧出现客户/商品、覆盖不足与查询失败 |
| 精度/序列化 | 超 JS 安全整数 ID、Decimal 分精度、SUM 超单行范围、半分舍入、大计数 |
| 动态执行 | S05 有/无下降、依据结果选择不同工具、异常停止与证据关联 |
| 计划/性能 | 实际数据加载后 ANALYZE，再检查 EXPLAIN (ANALYZE, BUFFERS)；小表顺序扫描可能合理 |

后续执行须记录版本、数据库环境、数据集配置/指纹、SQL 模板/参数、计划、实际结果与独立预期。独立预期不能只复用业务工具聚合实现。本文的静态查询审阅不代替数据库语法执行、集成测试、性能测试或产品验收。

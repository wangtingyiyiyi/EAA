# M0.3 V1.0 ER 图

归档日期：2026-11-11（Asia/Shanghai）。**设计已冻结；数据库尚未创建或验证。** 字段、可空性、精度与约束以 [数据库设计](DATABASE_DESIGN.md)为准，来源边界同该文第 1 节。

## 五表与五条关系

```mermaid
erDiagram
    regions ||--o{ customers : "region_id"
    regions ||--o{ sales_orders : "region_id"
    customers ||--o{ sales_orders : "customer_id"
    sales_orders ||--|{ sales_order_items : "order_id"
    products ||--o{ sales_order_items : "product_id"

    regions {
        BIGINT id PK "auto increment"
        VARCHAR_50 name UK "NOT NULL, nonblank"
    }
    customers {
        BIGINT id PK "auto increment"
        VARCHAR_100 name "NOT NULL, nonblank"
        BIGINT region_id FK "NOT NULL"
    }
    products {
        BIGINT id PK "auto increment"
        VARCHAR_100 name "NOT NULL, nonblank"
    }
    sales_orders {
        BIGINT id PK "auto increment"
        VARCHAR_50 order_no UK "NOT NULL, nonblank"
        BIGINT customer_id FK "NOT NULL"
        BIGINT region_id FK "NOT NULL, transaction snapshot"
        VARCHAR_20 status "NOT NULL, UNPAID or PAID or CANCELLED"
        NUMERIC_12_2 total_amount "NOT NULL, positive"
        TIMESTAMPTZ_3 created_at "NOT NULL"
        TIMESTAMPTZ_3 paid_at "nullable, required for PAID"
    }
    sales_order_items {
        BIGINT id PK "auto increment"
        BIGINT order_id FK "NOT NULL"
        BIGINT product_id FK "NOT NULL"
        INTEGER quantity "NOT NULL, positive"
        NUMERIC_12_2 unit_price "NOT NULL, positive"
        NUMERIC_12_2 item_amount "NOT NULL, quantity x unit_price"
    }
```

图中 `VARCHAR_50` 表示 `VARCHAR(50)`，`VARCHAR_100` 表示 `VARCHAR(100)`，`VARCHAR_20` 表示 `VARCHAR(20)`，`NUMERIC_12_2` 表示 `NUMERIC(12,2)`，`TIMESTAMPTZ_3` 表示 `TIMESTAMPTZ(3)`；下划线是 Mermaid 类型标签的简写，不是 SQL 自定义类型。

`||` 表示恰好一个父记录；`o{` 表示零到多条子记录；`|{` 表示一到多条。订单→明细的 1..N 是业务不变量，**图示不表示 FK 或普通 CHECK 已能强制父订单至少有一条明细**。该不变量由同一事务的写入校验与 seed 独立验证落实，当前尚未实现。

| 关系 | 必填外键 | 引用动作 |
| --- | --- | --- |
| regions 1:N customers | customers.region_id | DELETE RESTRICT / UPDATE NO ACTION |
| regions 1:N sales_orders | sales_orders.region_id | DELETE RESTRICT / UPDATE NO ACTION |
| customers 1:N sales_orders | sales_orders.customer_id | DELETE RESTRICT / UPDATE NO ACTION |
| sales_orders 1:N sales_order_items | sales_order_items.order_id | DELETE RESTRICT / UPDATE NO ACTION |
| products 1:N sales_order_items | sales_order_items.product_id | DELETE RESTRICT / UPDATE NO ACTION |

两条 regions 出边不同：客户归属和订单交易快照不能合并。商品与订单通过明细形成多对多，不再增加第六条直接关系。区域可无客户/订单，客户可无订单，商品可未售。

## 图外约束

- 五表 `id` 均 BIGINT 自增 PK；`order_no` 唯一，`regions.name` 唯一；其他名称不唯一。
- `paid_at` 为唯一可空字段；PAID 必须有支付时间且不早于创建时间，UNPAID/CANCELLED 的支付时间为空。
- `item_amount = quantity × unit_price` 可用同行 CHECK；`total_amount = SUM(item_amount)`、每单至少一条明细、创建时订单与客户区域一致由事务化业务校验与 seed 验证承担。
- 已支付交易不可由普通接口任意修改；金额、明细、区域快照不随维度变化回写。
- 时间按 Asia/Shanghai 解释，按 TIMESTAMPTZ(3) 保存；金额统一 CNY、精确到分。统计只使用 PAID 和 paid_at 左闭右开窗口。

静态核对范围：五表、五条 1:N、五个 FK、21 个字段与数据库字典/Prisma 列名映射一致。Mermaid 图是设计表达，不代表数据库或业务约束已部署；尚未在渲染器中验证显示效果。

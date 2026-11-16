# Product Dictionary V2.0 — 固定商品字典

归档日期：2026-11-16（Asia/Shanghai）。状态：Main 已批准，完整字典已归档；仅设计与 Seed 配置规格，尚未实施或写入数据库。

批准依据：本次用户《Product Dictionary V2.0 仅文档归档任务》提供的完整权威 50 行数据、价格、销售单位与编码规则。关联讨论：[Main｜项目决策与总控](chatgpt-conversation://6af2d944-c11c-83ee-89c0-dd4805d7bff9)。本文件依据本次明确提供的数据，不声称恢复不可读的历史助手正文。

关联：[项目入口](../../PROJECT_CONTEXT.md) · [M1.3 Seed 设计](M1.3_SEED_DESIGN.md) · [交付清单](../milestones/M1.3_DELIVERY_CHECKLIST.md)。

## 1. 使用与变更边界

- 使用真实品牌、合理描述性商品名称；不要求逐一核验官方 SKU。名称不是官方 SKU 或实时在售承诺。
- `price` 为固定模拟人民币基础单价，单位为元（CNY），按对应 `sales_unit` 计价；统一展示两位小数，不代表官方报价或实时市场价格。无折扣、无随机价格波动，后续实施使用 Decimal 或整数分精确计算。
- `sales_unit` 仅属于 Seed 配置，不新增数据库列。每条明细的 quantity 按该销售单位计数；例如“中性笔 12 支装”的 1 盒、“商用抽纸 12 包装”的 1 箱均为一个销售单位，不再乘包装内数量。
- 震旦系列明确使用 A10 / A20，取代 Swift / Plane；不得混用旧系列。
- 本次不修改 Schema、迁移或业务代码，不创建 Seed 实现、不执行数据库操作。M1.3 仍为实施未启动、0/22，未达到 Data Ready。

## 2. 编码与结构

`code = 品牌前缀 + "-" + 三位序号`，品牌前缀与序号之间使用连字符，例如 `ELE-LEN-001`。每品牌按下表原顺序从 001 连续编号，跨系列不重置。编码与整行属性稳定唯一映射，不因名称排序或价格变化重新编号；后续变更须经 Main 明确批准。

| category | 品类 | brand | 前缀 | 数量 | 序号范围 |
| --- | --- | --- | --- | --- | --- |
| ELECTRONICS | 电子设备 | 联想 | ELE-LEN | 8 | 001～008 |
| ELECTRONICS | 电子设备 | 罗技 | ELE-LOG | 8 | 001～008 |
| OFFICE_SUPPLIES | 办公用品 | 得力 | OFF-DEL | 7 | 001～007 |
| OFFICE_SUPPLIES | 办公用品 | 晨光 | OFF-MG | 7 | 001～007 |
| CONSUMABLES | 日常耗材 | 维达 | CON-VIN | 6 | 001～006 |
| CONSUMABLES | 日常耗材 | 清风 | CON-BRE | 6 | 001～006 |
| FURNITURE | 办公家具 | 宜家 | FUR-IKE | 4 | 001～004 |
| FURNITURE | 办公家具 | 震旦 | FUR-AUR | 4 | 001～004 |

共 4 类、8 品牌、16 系列、50 商品；品类商品数依次为 16 / 14 / 12 / 8，每品类 2 品牌，每品牌 2 系列，每系列 2～4 商品。下表是逐商品权威配置，保留批准原顺序。

## 3. 完整字典（50 行）

| code | category | brand | series | name | price | sales_unit |
| --- | --- | --- | --- | --- | --- | --- |
| ELE-LEN-001 | ELECTRONICS | 联想 | ThinkPad E | E14 商务笔记本 | 5299.00 | 台 |
| ELE-LEN-002 | ELECTRONICS | 联想 | ThinkPad E | E16 商务笔记本 | 5999.00 | 台 |
| ELE-LEN-003 | ELECTRONICS | 联想 | ThinkPad E | E14 高配商务笔记本 | 6799.00 | 台 |
| ELE-LEN-004 | ELECTRONICS | 联想 | ThinkPad E | E16 高配商务笔记本 | 7499.00 | 台 |
| ELE-LEN-005 | ELECTRONICS | 联想 | ThinkBook 14 | 轻薄办公笔记本 | 4499.00 | 台 |
| ELE-LEN-006 | ELECTRONICS | 联想 | ThinkBook 14 | 商务办公笔记本 | 4999.00 | 台 |
| ELE-LEN-007 | ELECTRONICS | 联想 | ThinkBook 14 | 高性能办公笔记本 | 5699.00 | 台 |
| ELE-LEN-008 | ELECTRONICS | 联想 | ThinkBook 14 | 高配办公笔记本 | 6299.00 | 台 |
| ELE-LOG-001 | ELECTRONICS | 罗技 | MX Master | 无线办公鼠标 | 599.00 | 个 |
| ELE-LOG-002 | ELECTRONICS | 罗技 | MX Master | 高精度无线鼠标 | 699.00 | 个 |
| ELE-LOG-003 | ELECTRONICS | 罗技 | MX Master | 商务无线鼠标 | 799.00 | 个 |
| ELE-LOG-004 | ELECTRONICS | 罗技 | MX Master | 多设备无线鼠标 | 899.00 | 个 |
| ELE-LOG-005 | ELECTRONICS | 罗技 | Ergo | 人体工学无线鼠标 | 399.00 | 个 |
| ELE-LOG-006 | ELECTRONICS | 罗技 | Ergo | 垂直人体工学鼠标 | 499.00 | 个 |
| ELE-LOG-007 | ELECTRONICS | 罗技 | Ergo | 轨迹球无线鼠标 | 599.00 | 个 |
| ELE-LOG-008 | ELECTRONICS | 罗技 | Ergo | 高级人体工学鼠标 | 699.00 | 个 |
| OFF-DEL-001 | OFFICE_SUPPLIES | 得力 | 莱茵河 | A4 70g 复印纸 | 28.00 | 包 |
| OFF-DEL-002 | OFFICE_SUPPLIES | 得力 | 莱茵河 | A4 80g 复印纸 | 35.00 | 包 |
| OFF-DEL-003 | OFFICE_SUPPLIES | 得力 | 莱茵河 | A3 70g 复印纸 | 49.00 | 包 |
| OFF-DEL-004 | OFFICE_SUPPLIES | 得力 | 莱茵河 | A3 80g 复印纸 | 59.00 | 包 |
| OFF-DEL-005 | OFFICE_SUPPLIES | 得力 | 金佳铂 | A4 70g 复印纸 | 32.00 | 包 |
| OFF-DEL-006 | OFFICE_SUPPLIES | 得力 | 金佳铂 | A4 80g 复印纸 | 39.00 | 包 |
| OFF-DEL-007 | OFFICE_SUPPLIES | 得力 | 金佳铂 | A3 80g 复印纸 | 65.00 | 包 |
| OFF-MG-001 | OFFICE_SUPPLIES | 晨光 | 孔庙祈福 | 中性笔 12 支装 | 36.00 | 盒 |
| OFF-MG-002 | OFFICE_SUPPLIES | 晨光 | 孔庙祈福 | 按动中性笔 12 支装 | 42.00 | 盒 |
| OFF-MG-003 | OFFICE_SUPPLIES | 晨光 | 孔庙祈福 | 文具礼盒 | 89.00 | 盒 |
| OFF-MG-004 | OFFICE_SUPPLIES | 晨光 | 孔庙祈福 | 笔记本套装 | 59.00 | 套 |
| OFF-MG-005 | OFFICE_SUPPLIES | 晨光 | 大馥大桂 | 中性笔 12 支装 | 39.00 | 盒 |
| OFF-MG-006 | OFFICE_SUPPLIES | 晨光 | 大馥大桂 | 笔记本套装 | 69.00 | 套 |
| OFF-MG-007 | OFFICE_SUPPLIES | 晨光 | 大馥大桂 | 文具礼盒 | 99.00 | 盒 |
| CON-VIN-001 | CONSUMABLES | 维达 | 超韧 | 3 层抽纸 6 包装 | 29.00 | 提 |
| CON-VIN-002 | CONSUMABLES | 维达 | 超韧 | 4 层抽纸 6 包装 | 35.00 | 提 |
| CON-VIN-003 | CONSUMABLES | 维达 | 超韧 | 4 层卷纸 12 卷装 | 39.00 | 提 |
| CON-VIN-004 | CONSUMABLES | 维达 | 蓝色经典 | 3 层抽纸 6 包装 | 25.00 | 提 |
| CON-VIN-005 | CONSUMABLES | 维达 | 蓝色经典 | 3 层卷纸 10 卷装 | 32.00 | 提 |
| CON-VIN-006 | CONSUMABLES | 维达 | 蓝色经典 | 4 层卷纸 12 卷装 | 42.00 | 提 |
| CON-BRE-001 | CONSUMABLES | 清风 | 原木 | 3 层抽纸 6 包装 | 26.00 | 提 |
| CON-BRE-002 | CONSUMABLES | 清风 | 原木 | 3 层卷纸 10 卷装 | 30.00 | 提 |
| CON-BRE-003 | CONSUMABLES | 清风 | 原木 | 商用抽纸 12 包装 | 59.00 | 箱 |
| CON-BRE-004 | CONSUMABLES | 清风 | 金装 | 4 层抽纸 6 包装 | 35.00 | 提 |
| CON-BRE-005 | CONSUMABLES | 清风 | 金装 | 4 层卷纸 12 卷装 | 45.00 | 提 |
| CON-BRE-006 | CONSUMABLES | 清风 | 金装 | 商用抽纸 12 包装 | 79.00 | 箱 |
| FUR-IKE-001 | FURNITURE | 宜家 | MICKE 米克 | 小型办公桌 | 499.00 | 件 |
| FUR-IKE-002 | FURNITURE | 宜家 | MICKE 米克 | 双抽屉办公桌 | 799.00 | 件 |
| FUR-IKE-003 | FURNITURE | 宜家 | MITTZON 米特丛 | 标准办公桌 | 1299.00 | 件 |
| FUR-IKE-004 | FURNITURE | 宜家 | MITTZON 米特丛 | 升降办公桌 | 2499.00 | 件 |
| FUR-AUR-001 | FURNITURE | 震旦 | A10 | 中背办公椅 | 899.00 | 件 |
| FUR-AUR-002 | FURNITURE | 震旦 | A10 | 高背办公椅 | 1299.00 | 件 |
| FUR-AUR-003 | FURNITURE | 震旦 | A20 | 标准办公椅 | 1099.00 | 件 |
| FUR-AUR-004 | FURNITURE | 震旦 | A20 | 高背办公椅 | 1599.00 | 件 |

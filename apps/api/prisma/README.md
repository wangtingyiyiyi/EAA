# M1.2 Prisma 数据库基线

M1.1 时此处只有占位说明，未安装 Prisma 或连接数据库；该历史事实保留于 M1.1 归档。
M1.2 已新增 schema.prisma、migrations/ 及测试入口，当前**已验收、已归档（2026-11-14）**。

- [M1.2阶段归档](../../../docs/milestones/M1.2_ARCHIVE.md)
- [实施说明、冻结设计差异与复现命令](../../../docs/development/M1.2_DATABASE.md)
- [实际验证结果与历史阻塞](../../../docs/testing/M1.2_VERIFICATION.md)
- [M0.3 冻结原文](../../../docs/architecture/DATABASE_DESIGN.md)

仅 Node/Prisma 接收数据库凭据。CHECK/PAID 部分索引在 migration.sql 手工维护；不能用无谓词普通索引代替。
当前没有 seed、业务分析工具或 Agent 实现；普通 CHECK 不保证跨行金额合计或非空明细。

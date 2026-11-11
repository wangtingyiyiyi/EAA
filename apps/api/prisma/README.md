# Prisma 接入预留

M1.1 仅配置根目录 `.env.example` 的 `DATABASE_URL`，由 Node 进程读取。
尚未安装 Prisma、定义 schema、生成客户端、创建迁移或连接数据库。
后续实施必须遵循 `docs/architecture/DATABASE_DESIGN.md` 和 ADR-002，
核对 BigInt/Decimal DTO、CHECK 和 PAID 部分索引后再选择并锁定 Prisma 版本。
Python Agent 和浏览器不接收数据库凭据。此目录不是已完成的持久层。

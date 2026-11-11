# Python Agent 骨架

仅有 FastAPI + Pydantic 健康响应和 pytest。根目录 `pnpm setup:agent` 安装隔离环境，
`pnpm test:agent` 测试；启动使用根目录 `pnpm dev`。
DeepSeek 的服务端环境变量在根 `.env.example` 预留，本阶段不读取密钥、不安装 SDK、不发起模型调用。
本进程不接收根 `.env` 的 DATABASE_URL。没有分析路由、业务工具或数据库访问。

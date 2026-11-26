# Python Agent 骨架

仅有 FastAPI + Pydantic 健康响应和 pytest。根目录 `pnpm setup:agent` 安装隔离环境，
`pnpm test:agent` 测试；启动使用根目录 `pnpm dev`。
DeepSeek 的服务端环境变量在根 `.env.example` 预留，本阶段不读取密钥、不安装 SDK、不发起模型调用。
本进程不接收根 `.env` 的 DATABASE_URL。没有分析路由、业务工具或数据库访问。

## 真实 Agent S01 任务准备

[S01-A 实施规范 V1.0](../../docs/milestones/AGENT_S01_IMPLEMENTATION_SPEC.md)为唯一规范入口，已收敛 118+6 决策，DESIGN FROZEN / IMPLEMENTATION NOT AUTHORIZED；Node 网关基线仍为已验收提交 `74d5c4c`。R-02 已解决，标准 API 与全项目类型检查通过；AT-17/18 继续保留。

当前仅进行规范归档，暂不开始实施。模型、依赖策略、累计 8M/3T 分配已纳入已确认设计；正式依赖下载、可信身份与 Ledger 首次初始化、CLI 实现及真实模型验收仍须独立工程授权并取得实际证据。

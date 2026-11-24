# Python Agent 骨架

仅有 FastAPI + Pydantic 健康响应和 pytest。根目录 `pnpm setup:agent` 安装隔离环境，
`pnpm test:agent` 测试；启动使用根目录 `pnpm dev`。
DeepSeek 的服务端环境变量在根 `.env.example` 预留，本阶段不读取密钥、不安装 SDK、不发起模型调用。
本进程不接收根 `.env` 的 DATABASE_URL。没有分析路由、业务工具或数据库访问。

## 真实 Agent S01 任务准备

[实施任务书 V0.2 草案](../../docs/milestones/AGENT_S01_IMPLEMENTATION_DRAFT.md)以已验收提交 `74d5c4c` 为 Node 网关基线。R-02 已解决，标准 API 与全项目类型检查通过；AT-17/18 继续保留。

当前仅完成只读准备和任务书更新，暂不开始实施。模型、依赖下载和调用预算待 Main 确认；候选 CLI、依赖、配置传递及真实模型验收均尚未落地。

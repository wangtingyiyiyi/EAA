# M1.1 工程架构与技术栈

> M1.1 历史快照。当前模块与请求路径见[文档索引](../README.md)。

归档日期：2026-11-12。对应 M1.1 V1.0 工程归档；当前只实现健康链路。
[阶段入口](../milestones/M1.1_ARCHIVE.md) · [决策依据](../decisions/ADR-003-monorepo-engineering.md)

## 1. 技术栈与实施状态

| 部分 | 技术 | 当前职责 |
| --- | --- | --- |
| Web | React、TypeScript、Vite、Ant Design、ECharts | 连接检查页面、状态提示与连接图 |
| Node API | Node.js、TypeScript、Express、tsx | 自身健康接口、调用 Python 并验证响应、失败传播 |
| Python Agent | Python 3.11、FastAPI、Pydantic、Uvicorn | 健康接口与响应模型；没有 Agent 业务 |
| shared | TypeScript 独立工作区包 | 前端与 Node 共用健康响应类型 |
| 依赖管理 | pnpm workspace、uv、两份锁文件 | JS/TS 工作区与 Python 项目分别管理 |
| 验证 | Node 内置测试、pytest、Playwright、smoke 脚本 | 接口、真实服务链路与浏览器行为 |
| 版本控制 | Git | 本地 main；基线提交见阶段归档 |

2026-11-11 的实测版本见 [原验收记录](../testing/M1.1_VERIFICATION.md)；声明版本范围与实际锁定版本不同。
PostgreSQL 已有设计、只有连接示例；Prisma、DeepSeek 只有预留。没有建表、迁移、数据库查询、模型调用、SSE 或分析业务。
本项目未引入 Turborepo、Docker、CI 或生产发布配置。

## 2. Monorepo 与模块边界

Monorepo 是把多个应用/包放在同一 Git 仓库的组织方式，不是一种语言，也不意味着各程序合并为一个进程。
前后端分离讨论职责与通信方式；Monorepo 讨论代码与版本管理，两者可以同时采用。

| 目录 | 边界 |
| --- | --- |
| apps/web | 面向浏览器的交互与展示 |
| apps/api | 当前健康接口；未来可信业务规则和数据库访问入口 |
| apps/agent | 当前 Python 健康服务；未来模型与工具编排 |
| packages/shared | JS/TS 双方公开的类型契约，不包含应用内部实现 |
| scripts | 开发和验证流程，不承载销售业务 |
| docs | 产品/数据基线、工程说明、决策和执行证据 |

pnpm-workspace.yaml 发现 apps/web、apps/api、packages/*，按各 package.json 的 name 识别包。
`@eaa/shared` 来自 shared/package.json 的 name；`workspace:*` 要求使用工作区本地包。
Python 在同一 Git 仓库内，但不属于 pnpm 工作区包，其依赖由 uv 管理。

## 3. 当前真实请求链路

```mermaid
sequenceDiagram
    participant B as 浏览器 React
    participant V as Vite :5173
    participant N as Node API :3001
    participant P as Python :8000
    B->>V: GET /api/health/system
    V->>N: 代理转发，路径不变
    N->>P: fetch GET /health
    P-->>N: 200 + JSON
    N-->>V: 200 + 链路状态
    V-->>B: JSON
    B->>B: 更新页面并加载 ECharts
```

[App.tsx](../../apps/web/src/App.tsx) 用相对路径 fetch；[Vite 配置](../../apps/web/vite.config.ts) 将 `/api` 转发到 API_PROXY_TARGET，默认 3001。
浏览器 Network 面板只显示浏览器发往 5173 的请求；Vite→Node、Node→Python 是服务端请求。
[Node app.ts](../../apps/api/src/app.ts) 中的 `fetch(new URL('/health', agentBaseUrl), ...)` 是访问 Python 的实际连接点。
[Python main.py](../../apps/agent/app/main.py) 的 `@app.get('/health')` 注册接收规则，由 Uvicorn 监听端口。

服务按 HTTP 地址、端口、方法和路径协作；Node 不导入 Python 函数，也不依赖 Python 处理函数的名字。
Vite 代理适用于当前开发/预览；前端生产静态产物不会执行此配置，生产入口转发尚未实施。

## 4. 接口契约与故障传播

| 接口 | 成功 | Python 不可用时 |
| --- | --- | --- |
| Python GET /health | 200：service=agent、status=ok | Python 本身可能没有响应 |
| Node GET /api/health | 200：service=api、status=ok | 仍为 200，不访问 Python |
| Node GET /api/health/system | 200：service=api、status=ok，并包含 agent 健康结果 | 503：status=degraded，agent.status=unavailable |

Node 自身健康与下游链路健康分开。数据库和模型均不在当前健康检查范围内。

[app.ts](../../apps/api/src/app.ts) 的处理顺序：

1. 接收链路检查请求，建立 AbortController 和超时定时器。
2. 请求 Python；等待期间该异步处理函数暂停，Node 可以处理其他请求。
3. 检查 HTTP 状态，再读取 JSON 并核对 service/status。
4. 成功则返回约定 JSON；任一异常进入 catch，返回统一 503。
5. finally 清理定时器。超时覆盖响应头和 body 读取，默认 2000ms。

Python 已停止时通常是连接被拒绝，fetch 直接抛错；接受连接却不响应时才等到超时。
`Agent HTTP failure` 是已收到非 2xx 响应时主动抛出的错误，不是所有失败都会执行到这一行。
当前对外不区分这些失败原因，也没有详细故障日志与追踪系统。

## 5. Node 与 Python 的代码组织

[Node index.ts](../../apps/api/src/index.ts) 负责读取/校验配置、创建应用、监听和退出；
[Node app.ts](../../apps/api/src/app.ts) 负责路由行为。`createApp(agentBaseUrl, timeoutMs)` 显式接收依赖，测试可传入受控上游和短超时。
目前两个接口不需要提前建立大量 controller/service/repository 空层。

Node 是运行 JavaScript 的环境，Express 是运行在其上的 HTTP 框架。
API 开发使用 tsx 加载转换 TypeScript；生产构建由 tsc 生成 JavaScript。
Python 通过 FastAPI 定义路由、Pydantic 声明响应结构、Uvicorn 提供 HTTP 运行入口。
Pydantic 的数据模型不是大语言模型；当前 HealthResponse 只约束健康响应。

## 6. 类型、构建与运行

[shared 的 package.json](../../packages/shared/package.json) 将入口指向 dist/index.js 与 dist/index.d.ts。
构建生成 JS 和声明文件；当前只有类型，JS 几乎不包含业务内容。

`import type` 是 TypeScript 语法，由调用方代码的转换工具移除，与 shared 的 outDir 配置没有因果关系。
类型检查工具读取 `.d.ts`，浏览器/Node 不把 `.d.ts` 作为程序执行。普通值导入才需要运行时实现。
类型不自动验证外部 JSON；Node 的响应检查是独立的运行时校验。

| 场景 | 当前流程 |
| --- | --- |
| 根 pnpm dev | 环境检查 → shared 构建 → dev.mjs 协调启动三个服务 |
| Web 开发 | Vite 转换 TS/TSX 并提供模块，浏览器执行 JS |
| API 开发 | tsx watch 转换加载 TypeScript，Node 执行 |
| shared build | tsc → packages/shared/dist，含 JS 与 .d.ts |
| API build | tsc → apps/api/dist；仍需要 Node 与运行依赖 |
| Web build | tsc --noEmit → Vite 构建 → apps/web/dist |
| Python | 当前不生成 dist；交付源码/锁文件，在匹配环境中由 Uvicorn 运行 |

Vite/tsx 的开发转换不等于完整类型检查。纯类型导入可以在不解析声明内容的情况下被转换工具去掉，
不能断言 shared 没有 dist 时开发服务必然无法启动。预构建保证声明入口可用、类型检查一致，并为未来值导入准备产物。
shared 当前只在开发启动前构建一次，修改后需重新构建；`pnpm typecheck` 再检查调用方。

## 7. 配置与信任边界

根 .env 由脚本读取，进程环境变量优先。Node 接收合并后的配置，Python 不读取根 .env，且启动环境显式移除 DATABASE_URL。
Web 启动不接收根 .env 的数据库/模型配置，脚本还把继承环境中的 DATABASE_URL、DEEPSEEK_API_KEY 清空。
这不是完整的环境变量白名单或进程安全隔离；以后扩展密钥时仍须审查传递方式。不能把凭据放入浏览器可见的 VITE_* 配置。
DEEPSEEK_* 尚未接入 Python，DATABASE_URL 尚未用于连接数据库。

未来职责按 ADR-002：数据库凭据、Prisma 和受控查询留在 Node，Python/模型不直接访问数据库。
身份校验、授权与业务工具尚未实现，本次只归档职责方向，不宣称已有安全功能。

## 8. 当前取舍与适用边界

单仓库方便共享类型和跨应用修改，也扩大公共变更影响；双后端复用 TS/Python 生态，也增加 HTTP 契约、失败传播和部署成本。
它们不是所有产品的标准答案。当前先用明确脚本完成小规模工程，未引入额外任务编排平台。
后续如业务复杂度增长，应按真实变化拆模块；构建、测试、生产就绪分别验收。

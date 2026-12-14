# M1.1 本地开发、构建与交付说明

> M1.1 历史快照。当前安装、运行与回归命令见[根 README](../../README.md)。

归档日期：2026-11-12。实际入口以根 [package.json](../../package.json) 为准。
[架构说明](../architecture/ENGINEERING_ARCHITECTURE.md) · [代码导读](CODE_READING_GUIDE.md)

## 1. 本机环境与不自动升级原则

正式工程位于 `/Users/tingyi/Documents/workSpace/tingyi/enterprise-analytics-agent`。
所有命令从该根目录执行。先运行不依赖项目 node_modules 的检查：

```sh
node scripts/check-env.mjs
```

| 工具 | 项目约束/实际检查 | 2026-11-11 已验证环境 |
| --- | --- | --- |
| Node | >=22.12 | 24.0.0 |
| pnpm | 8.10.0 | 8.10.0 |
| Python | pyproject 声明 >=3.11,<3.13；当前脚本默认并检查 3.11 | 已安装 3.11.15；系统默认 3.9.6 不使用 |
| uv | 检查可用；没有实现版本下限检查 | 0.11.23 |
| Git | 检查可用；没有实现版本下限检查 | 2.39.2 |
| npm | 不参与项目依赖管理，不在 check-env 中检查 | 11.3.0 |

版本不满足时先说明差异并得到用户确认，不全局升级、不下载替代解释器、不修改 shell 配置。
检查脚本禁止 Corepack 联网；Python 脚本设置 UV_PYTHON_DOWNLOADS=never。
实际代码不强制普通依赖安装全程离线，执行者必须遵守 AGENTS.md 的下载确认规则。

## 2. 安装与环境变量

已有缓存时：

```sh
pnpm install --frozen-lockfile --offline --package-import-method=copy
pnpm setup:agent:offline
# 尚无 .env 时才复制，保留已有文件
cp -n .env.example .env
```

Node 依赖在 node_modules，Python 依赖在 apps/agent/.venv，缓存位于 .local，均不提交 Git。
两份锁文件必须保留。离线资源不足时停止，列出缺项并先确认，不能自动回退联网。
首次从 Git 克隆的工程不包含依赖、缓存或浏览器，缺少这些资源是正常现象。
`pnpm install --frozen-lockfile`、`pnpm setup:agent`、浏览器安装都可能下载资源，必须先确认。
当前默认设置可在没有真实 .env、数据库或模型密钥时运行健康检查。

配置字段：

| 字段 | 消费者与含义 |
| --- | --- |
| API_HOST / API_PORT | Node 监听，默认 127.0.0.1:3001 |
| AGENT_HOST / AGENT_PORT | Python 监听，默认 127.0.0.1:8000 |
| AGENT_BASE_URL | Node 请求 Python 的服务地址 |
| AGENT_TIMEOUT_MS | Node 上游请求超时，默认 2000；校验为整数 1–30000 |
| WEB_HOST / WEB_PORT | Vite 开发监听，默认 127.0.0.1:5173，端口占用不自动切换 |
| API_PROXY_TARGET | Vite 的 /api 转发地址 |
| DATABASE_URL | 仅数据库连接示例；Node 尚未连接数据库 |
| DEEPSEEK_API_KEY / BASE_URL / MODEL | 预留，不调用模型、不要求填写真实密钥 |

[.env.example](../../.env.example) 使用 DEEPSEEK_BASE_URL、DEEPSEEK_MODEL 两个完整字段名。
根 dev 脚本读取 .env，显式进程环境变量优先。单独启动子包不会自动读取根 .env。
若复制示例后改端口，还要同步 AGENT_BASE_URL、API_PROXY_TARGET；示例里的显式 URL 不会随端口自动改写。

## 3. 根开发命令的执行路径

```sh
pnpm dev
```

```text
node scripts/check-env.mjs
  && pnpm --filter @eaa/shared build
  && node scripts/dev.mjs
```

`&&` 表示上一步成功才继续。pnpm 按 workspace 配置发现目录，再按 package.json 的 name 找到 @eaa/shared。
其 build 实际执行 tsc。之后 dev.mjs 并发启动 Vite、API 的 tsx watch，以及 uv run 的 Uvicorn 服务。
Python 启动使用 --frozen --no-sync，启动时不进行依赖同步；环境必须事先准备好。
脚本检查 Node→Python 链路就绪；页面打开后点击按钮才执行浏览器端的健康请求。
Ctrl+C 触发服务清理。进程已启动不等于服务已就绪，也不等于业务可用。

共享类型改变时，可以重启根 dev，或在另一终端执行以下命令，再检查调用方：

```sh
pnpm --filter @eaa/shared build
pnpm typecheck
```

当前没有 shared 的自动监听构建。修改运行时公共函数时，还需要关注消费服务是否重新加载，不保证只重建就完成热更新。

## 4. scripts 目录职责

| 文件 | 职责与入口 |
| --- | --- |
| check-env.mjs | 只读环境检查，pnpm check:env |
| dev.mjs | 多进程启动、健康就绪检查与退出管理 |
| lib.mjs | 配置读取、子进程、缓存路径、就绪和关闭公共函数 |
| agent.mjs | uv 安装或 pytest 的委托入口，包含解释器下载保护 |
| smoke.mjs | 使用构建产物和临时端口，测试真实链路与上游停止后的 503 |
| browser.mjs | 使用已有 Chromium，验证页面交互与图表；需要先启动 dev |

简单工具命令直接写在 package.json；涉及等待、多个进程、分支或资源清理时再使用独立脚本。
脚本数量不是质量指标，避免替现成工具重复实现功能。

## 5. 类型检查、构建与验证

```sh
pnpm build
pnpm typecheck
pnpm test:api
pnpm test:agent
pnpm test:smoke
```

先安装依赖并 build，再运行 smoke。API 测试使用受控 HTTP 上游，pytest 使用 FastAPI TestClient；
smoke 使用真实 Python 和构建产物，停止上游检查 503，并保留 Node liveness 200。
浏览器检查：

```sh
# 第一终端
pnpm dev
# 第二终端
pnpm test:browser
```

若现有 Chromium 缓存缺失，不自动下载，先确认；确认后的安装命令见根 README。
浏览器成功链路是真实请求，错误 UI 测试明确注入 503；真实 Python 下线由 smoke 验证。
截图保存 .local/m1.1-browser.png，当前脚本没有配置持续运行的 CI。

手动检查：

```sh
curl --fail http://127.0.0.1:8000/health
curl --fail http://127.0.0.1:3001/api/health
curl --fail http://127.0.0.1:5173/api/health/system
```

沙箱可能限制本机监听和浏览器进程；需要获准的执行环境，不应把权限失败误判为业务失败。
历史测试与警告见 [阶段归档](../milestones/M1.1_ARCHIVE.md)。本说明中的命令是复现方法，不表示归档当天已再次运行。

## 6. 为什么 Python 没有 dist

| 概念 | 在当前工程中的含义 |
| --- | --- |
| 类型检查 | tsc --noEmit 检查类型，不生成运行文件 |
| 编译/转换 | TS/TSX 转 JS；类型语法移除 |
| 打包 | Vite 分析模块、组织前端资源和 chunk |
| 构建 | 当前 package.json 为每个包约定的一组生成步骤 |
| 运行 | 浏览器、Node 或 Python 执行程序并处理实际请求 |
| 部署 | 将代码/产物、依赖、配置和运行环境交付到目标环境并启动管理 |

根 build 只调用 shared/api/web，生成三个 dist；Python 当前无需生成类似目录。
Python 可以交付应用源码、pyproject.toml 与 uv.lock，在目标环境准备独立依赖后由 Uvicorn 加载 app.main:app。
Python 运行可能涉及字节码，不能因此声称它完全没有编译过程；本项目没有额外配置 wheel 或可执行程序打包。
Node 的 dist 仍需 Node 与运行依赖；Web 产物需静态资源服务和生产 API 转发；shared 当前是类型包，不单独启动服务。

不要复制 Mac 的 .venv 到其他操作系统。容器镜像是可选部署形式，不是 Python 必需步骤。
本阶段没有部署目标、Dockerfile、生产进程管理或发布验证。pnpm build 成功不表示整个系统可以直接生产上线。

## 7. 常见定位

| 表现 | 先核对 |
| --- | --- |
| 找不到 @eaa/shared 类型 | 工作区安装是否完成、shared 的 dist/index.d.ts 是否生成 |
| 前端能打开但链路失败 | API/Python 是否运行；地址、代理和超时是否匹配 |
| Node liveness 200、system 503 | Node 可响应；检查 Python 连接或响应契约，不能仅判断为超时 |
| 离线安装失败 | 缓存是否齐全；先报缺项，不绕过确认联网 |
| 浏览器提示缺少可执行文件 | Chromium 是否已准备；先确认下载，不自动安装 |
| shutdown 日志显示 SIGTERM | 是否脚本主动清理；以顶层退出码、最终端口/进程检查判断，保留异常证据 |

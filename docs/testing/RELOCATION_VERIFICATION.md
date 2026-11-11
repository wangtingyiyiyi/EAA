# 独立工程迁移与环境保护记录

日期：2026-11-11（Asia/Shanghai）。目标目录：
`/Users/tingyi/Documents/workSpace/tingyi/enterprise-analytics-agent`。
本次按用户要求独立维护代码与文档，不进入 M1.2。

## 环境边界

| 工具 | 现有版本 | 本次处理 |
| --- | --- | --- |
| Node.js | 24.0.0 | 复用，不升级 |
| npm | 11.3.0 | 未用于安装项目依赖，不升级 |
| pnpm | 8.10.0 | 复用，匹配 packageManager |
| Git | 2.39.2 Apple Git-143 | 复用，仅初始化本地 main，无远程地址 |
| 默认 python3 | 3.9.6 | 不满足项目要求，未改动 |
| python3.11 | 3.11.15 | 复用本机已有解释器 |
| uv | 0.11.23 | 复用，不升级 |

本次没有联网下载新的工具、解释器、依赖包或浏览器。
Node 从已有缓存复用 216 个包，下载 0；Python 从已有缓存安装 22 个包。
缓存先完整复制到新目录，之后严格离线安装。没有直接复制旧 node_modules 或 .venv。
Node 使用 package-import-method=copy；Python 使用 link-mode=copy。
虚拟环境可引用本机原有的全局 Python 解释器，这是正常运行时依赖，不是引用旧工程。

`node scripts/check-env.mjs` 只读检查版本，缺少工具时退出 1，不安装、不升级。
已执行正常环境检查和缺少工具的负向检查；日志在 `.local/relocation-environment.log`、
`.local/relocation-missing-env.log`。
开发及 Python 安装入口前加入环境检查；Corepack 检查禁用网络，uv 禁止自动下载 Python。
`pnpm setup:agent:offline` 明确离线；普通 setup/install 与浏览器安装若需要下载，先告知并确认。
不修改 shell 配置、全局包或系统 Python。相关约束已记录在根 AGENTS.md 和 README。

## 完整性与独立性

迁移前逐文件核对原有 51 个文件，保存 `.local/migration-source-manifest.json`。
原 M0.1/M0.2/M0.3 专题文档与依赖锁文件原样保留。
为独立工程更新 README、AGENTS.md、package.json、scripts/lib.mjs、scripts/agent.mjs，
新增 scripts/check-env.mjs、本记录；索引与里程碑追加迁移事实。

检查新目录全部符号链接（包含依赖、虚拟环境和缓存），无链接解析到旧工程目录。
`node_modules/.modules.yaml` 的 storeDir 位于新工程 `.local/pnpm-store/v3`。
代码、配置、两份锁文件中没有旧工程绝对路径；历史日志中的旧路径仅为原始证据，不能解释为运行依赖。
原 M1.1 日志和截图已复制到新目录 `.local/initial-m1.1/`，无需保留旧目录来读取证据。

## 新目录实际验证

| 检查 | 结果 | 本地日志 |
| --- | --- | --- |
| pnpm frozen + offline + copy | 通过；216 reused，0 downloaded | `.local/relocation-node-install.log` |
| uv frozen + offline + copy + 禁止下载解释器 | 通过；22 个包 | `.local/relocation-python-install.log` |
| pnpm setup:agent:offline | 通过；检查环境、Checked 22 packages | `.local/relocation-agent-offline-entry.log` |
| pnpm build | 通过；Web 3.24s | `.local/relocation-build.log` |
| pnpm typecheck | 通过 | `.local/relocation-typecheck.log` |
| pnpm test:api | 5/5 通过 | `.local/relocation-api-test.log` |
| pnpm test:agent | 2/2 通过，1 warning，0.84s | `.local/relocation-pytest.log` |
| pnpm test:smoke | 通过；真实链路和 Python 下线后 503 | `.local/relocation-smoke.log` |
| pnpm dev + pnpm test:browser | 通过；真实按钮请求、图表、模拟 503 提示、0 page errors | `.local/relocation-browser.log` |
| 服务清理 | 通过；5173/3001/8000 均已停止 | 同上 |

原有两项非阻塞警告仍在：Vite 主包 624.40 kB（gzip 199.91 kB）；
Starlette TestClient 的 httpx 弃用提示。没有为消除警告而升级或下载依赖。
开发脚本清理子进程时可能打印 SIGTERM/ELIFECYCLE 提示；验证脚本退出码 0，端口关闭检查通过。
本次不验证数据库、DeepSeek 或产品分析功能，也没有生产部署/发布配置完成声明。

## Git 与旧副本清理

本地 `main` 已初始化，无远程地址、无推送。依赖、缓存、构建产物、虚拟环境与真实 .env 被忽略。
已在所有新目录验证通过后删除旧镜像中的工程代码、文档、配置、依赖、虚拟环境和缓存（16 个顶层条目）。
旧位置仅剩平台管理的 AGENTS.md 与空 sources/，不再保留项目源码或文档。
清理前再次比对 51 个原有文件；除已记录的迁移适配文件外，M0 专题与锁文件哈希均一致。
清理明细保存在新目录 `.local/relocation-cleanup.json`。

旧工程内容删除后，再次验证：

- `pnpm test:smoke` 退出 0：真实服务链路正常，停止 Python 后正确返回 503。
  日志 `.local/relocation-after-cleanup-smoke.log`。
- 开发启动 + 实际浏览器检查退出 0：按钮健康请求、ECharts 图表、错误状态正常，测试服务已停止。
  日志 `.local/relocation-after-cleanup-browser.log`。
- 首次清理后浏览器复测的功能断言已通过，但临时验证脚本在 Python 完成优雅退出前检查端口，
  导致关闭断言失败（退出 1）。已保留 `.local/relocation-after-cleanup-browser-first-attempt.log`；
  仅修正被忽略的本地测试脚本，使其在有限时间内等待端口关闭后重跑，最终退出 0。
  没有把首次失败改写为通过，也没有因此升级依赖或修改业务实现。
- 最终再查新目录符号链接，未解析到旧工程；旧工程代码/文档已不存在仍能运行。

源码、文档、两份锁文件及项目约束纳入本地 main 的首次提交；不包含依赖、缓存、真实环境变量或构建产物。
未修改全局 Git 配置或用户身份，不创建远程仓库、不推送。提交号可用 `git log -1 --oneline` 查看。

## 使用方式与边界

在本目录运行 `pnpm check:env` 查看环境，运行 `pnpm dev` 启动服务。
已有缓存可用 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 和
`pnpm setup:agent:offline` 重装；缺少缓存时停止，先确认下载内容，不擅自联网。
依赖与缓存不提交 Git，因此未来新机器克隆后仍需按锁文件安装，并先满足/确认运行环境。
独立源码已可交由 Git 管理；生产发布方案与业务功能仍未实现，不以本次迁移验收替代发布验收。

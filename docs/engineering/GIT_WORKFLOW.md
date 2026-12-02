# Git 工作流规范 V1.1

更新日期：2026-12-02（Asia/Shanghai）。M1.4-PROTOCOL-UPDATE-01 确立的 **Main-controlled Commit** 原条款见下方历史记录。指定试用 V3 的任务，授权、复核、验收及提交和推送时机以 [AI 协作协议 V3](AI_COLLABORATION_PROTOCOL.md) 为准。

## 现行规则

1. Work / Codex 默认禁止 git add、commit、push、tag，禁止通过脚本、别名、GUI 等间接执行；历史自动提交授权失效。例外必须由 Main 对单个任务明确授权动作、文件范围、边界与有效期，不得跨任务继承。
2. 开工时按 [V3「AI 可以自行推进」](AI_COLLABORATION_PROTOCOL.md#ai-可以自行推进)核对已有改动。Git 检查包括实际仓库、branch、完整 HEAD、工作区、暂存区、全部未跟踪文件，以及 stash / worktree、冲突、合并 / 变基、锁文件和并发状态。改动归属不明时暂停受影响的步骤，不自动 stash、清理、覆盖或提交。
3. 同一工作区只由一个 AI 写入，可按 V3 请另一 AI 只读复核；Git 层面不得借独立 worktree、stash 或其他引用绕过 Task 权限，发现 HEAD 或内容意外变化时停止报告。
4. Main 可在同一次验收中明确授权 Work 提交并推送到 `origin/main`。开工时已明确授权验收通过后的 Git 操作及适用的推送目标，验收和约定检查通过后，Work 按授权执行，无需再次确认。纯文档修改检查内容、Markdown、链接及 `git diff --check`，不重跑无关数据库或应用测试。[V3「完成时一次验收」](AI_COLLABORATION_PROTOCOL.md#完成时一次验收)
5. Work 按明确路径暂存本次获授权的文件，核对 staged diff、`git diff --cached --check` 与状态，再创建 Conventional Commit。获授权推送时，先核对远端基线和推送范围。任何 QA 后的内容或 HEAD 变化须重新核对，必要时补充 QA。
6. Work 报告完整提交号、文件范围和工作区状态。执行推送时核对远端分支指向，并一并报告结果。里程碑关闭仍由 Main 决定。
7. 不提交真实 .env、密钥、令牌、数据库密码、客户数据、本机数据库、依赖、缓存、日志或构建产物；不通过强制添加绕过忽略规则。只修改本任务必要文件，保留历史与失败证据。

## M1.4 手动提交历史条款

以下保留原第 5、6 条。V3 任务执行上方现行规则。

> 5. Main 审核并给出 APPROVE / REQUEST CHANGES / REJECT；APPROVE 不授权 Work 暂存或提交。Main 亲自按明确路径选择文件 git add，核对 staged diff、`git diff --cached --check` 与状态，再手动创建 Conventional Commit。任何 QA 后的内容或 HEAD 变化须重新核对，必要时补充 QA。
> 6. 未经 Main QA + Main commit 不算正式交付。Main 记录最终 hash、文件范围及剩余改动，后续 Work 以此为基线。不自动关闭里程碑或推送远程。

## 历史规则 V1.0（仅历史记录，M1.4 起不再授权执行）

以下 V1.0 原文保留供核查 M1.4 以前的授权与执行记录；其中自动 commit、Work 暂存、stash 和提交后报告流程不能作为当前任务的执行授权，现行流程以上文和[协作协议 V3](AI_COLLABORATION_PROTOCOL.md)为准。

状态：已冻结。归档日期：2026-11-14（Asia/Shanghai）。适用范围：Enterprise Analytics Agent 现有项目仓库与参与协作的各个 Thread。

### 1. 授权与边界

依据用户在《项目启动说明》中确认的 Git 工作流 V1.0：每个里程碑验收通过后，自动创建本地 Git Commit，无须逐次请求批准；禁止自动 Push。远程推送必须另有用户明确授权，本规范不提供推送授权。

验收通过以用户确认及适用验收记录为依据，不因代码完成、测试通过或创建 Commit 而自行判定里程碑验收通过。新增独立审计门禁仍须满足；本规范归档不表示 M1.2 整改或复审完成，也不授权启动 M1.3。

### 2. 提交范围与命名

- 使用 Conventional Commits：`<type>(<scope>): <description>`，scope 可省略。例如 `docs(git): archive Git workflow policy v1.0`、`feat(db): complete M1.2 database implementation`。
- 每次只提交当前任务相关、范围明确且已经核对的文件。使用明确路径的 `git add -- <path>`；不得通过 `git add .`、`git add -A` 或 `git commit -a` 混入其他 Thread 的内容。
- 只修改任务必要文件，不为提交而顺带更新索引、里程碑状态或其他无关文档。保留冻结记录与历史失败证据。
- 不提交真实 `.env`、密钥、访问令牌、数据库密码、客户数据、本机数据库、依赖、缓存、日志或构建产物；不得通过强制添加绕过忽略规则。

### 3. 提交前检查

1. 确认实际仓库根目录、当前分支、HEAD、已有提交、`git status --short`、暂存区、未跟踪文件、已有 stash 和 worktree；排查合并、变基、冲突与锁文件等进行中状态。
2. 检查工作区及暂存区 diff，核对每份改动的任务归属；辨认并保护其他 Thread 的未提交修改，不覆盖、不删除、不代为提交。
3. 执行与变更相关的测试与检查，记录实际命令、结果和环境限制。工程变更按适用范围检查 build、typecheck、pytest、API、数据库或服务链路；纯文档变更核对内容、链接、格式、范围及 `git diff --check`，无需为纯文档归档重跑无关应用或数据库测试。历史通过记录不得冒称本次重跑。
4. 检查提交内容是否含敏感信息、意外生成物或无关文件；必要时只输出命中路径与类别，避免将敏感值写入日志。
5. 只暂存明确文件，再复核 `git diff --cached`、`git diff --cached --check` 和 `git status --short`。提交前再次确认分支、HEAD、并行修改和文件范围未发生意外变化。
6. 范围和检查均符合要求后创建本地 Commit。遇到冲突、测试失败、归属不明或并行修改变化时停止当前提交动作，保留现场并报告，不扩大范围、不掩盖失败。

### 4. 并行 Thread、stash 与 worktree

多个 Thread 共用工作区时，Git 不会自动识别修改归属。操作前后都须复查状态；无法确认归属时停止。可在明确基线和任务范围后使用独立 worktree 隔离任务；worktree 共享仓库引用与 stash，不能据此假定 stash 序号固定。

需要暂时保护当前未提交内容时：

1. 在 stash 前记录分支、HEAD、工作区和暂存区状态、完整 diff、未跟踪文件清单及文件内容指纹；检查已有 stash。记录放在当前提交范围外，且不得泄露秘密。
2. 使用唯一描述执行 `git stash push -u -m '<unique-description>'`，包括未跟踪文件；不使用 `-a`，不擅自处理 ignored 文件。Ignored 文件仍在原处，不能被当作已进入 stash 的备份。
3. 记录新 stash 的完整对象 hash、描述、暂存内容及未跟踪文件清单，核对内容确实受保护，再确认工作区干净。如果没有创建新 stash，不得把已有 stash 当成本次备份。
4. 工作区干净后执行当前任务。不得以 `reset --hard`、`clean`、覆盖文件或自动丢弃 stash 来制造干净状态。
5. 确认当前任务提交成功后，优先 `git stash apply --index <recorded-stash-hash>`，恢复原有工作区与暂存状态。恢复前检查是否存在新修改或路径碰撞；有不安全情况则停止。
6. 核对恢复后的原有文件内容、模式、未跟踪文件、暂存状态和 diff 是否与 stash 前一致；当前任务新提交的文件单独核对。恢复后工作区重新出现原有未提交内容是预期结果。
7. 仅在完整恢复验证成功后，重新按记录的 hash 定位 stash 引用，再 `git stash drop '<matching-stash-ref>'`。不要盲信 `stash@{0}`，不要使用 `stash clear`，不要用先删除再验证的方式恢复。

恢复有冲突、失败或任何不确定性时，保留 stash，记录已恢复和未恢复部分并报告；不删除备份，不反复覆盖式 apply，也不通过自动 reset/clean 处理冲突。需要继续恢复时先保护现状、核对备份，再确定安全操作。

### 5. 提交后报告

提交完成后核对实际 Commit 内容与状态，并报告：

- Commit 的实际 hash、当前分支、提交信息及文件范围。
- 实际执行的检查与测试、结果及未执行项目，不虚构通过。
- 剩余未提交与未跟踪内容及其归属；其他 Thread 内容是否已完整恢复。
- 如使用 stash，报告其标识、恢复验证、是否已 drop 或仍保留，以及任何冲突。
- 明确是否执行了 Push；遵守本规范的自动里程碑提交只发生在本地。

本规范只归档已冻结的 Git 工作流；规范变更须有明确依据，不自行扩展为功能开发、里程碑验收或远程发布授权。

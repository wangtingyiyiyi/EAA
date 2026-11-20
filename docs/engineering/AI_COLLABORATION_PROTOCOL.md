# AI Collaboration Protocol V1.1

更新日期：2026-11-17（Asia/Shanghai）。依据：Main 任务 M1.4-PROTOCOL-UPDATE-01。自 M1.4 起采用 **Main-controlled Commit**，本次协议更新也按此执行；规则由 Main 授权，本次文档改动仍待 Main QA 与手动 commit，不能标记正式交付。V1.0 的 M1.3 授权与历史交付记录保留其原有时点含义，不构成新任务的提交授权。

## 1. 职责与事实来源

- Main（用户）负责设计决策、范围批准、亲自 QA、最终验收，以及选择文件暂存和手动 commit。
- Work / Codex 按 Task Contract 实施、验证并返回 Delivery Report；发现设计变更或范围扩大时，交 Main 决策。
- Git 仓库是跨 Thread 的权威事实来源；已提交基线以分支、完整 HEAD 和文档路径定位。待 QA 的工作区改动须通过完整 diff、文件清单和验证证据交接，不得冒充已提交基线。
- [PROJECT_CONTEXT.md](../../PROJECT_CONTEXT.md)为上下文入口，不替代详细规格、实际验证或 Main 批准记录。缺少关键上下文时，停止依赖它的工作并报告，禁止补造历史批准或证据。

## 2. Task Contract 与开始工作

先读 [AGENTS.md](../../AGENTS.md)、[项目入口](../../PROJECT_CONTEXT.md)、[文档索引](../README.md)和任务相关规格，遵循 [Git 工作流 V1.1](GIT_WORKFLOW.md)。

开始修改前检查实际仓库、branch、完整 HEAD、工作区 diff、staged diff、`git status --short --untracked-files=all`、未跟踪文件、stash / worktree 及合并、变基、冲突、锁文件和并发写入状态。**发现既存修改（含暂存或未跟踪文件）先停止并报告**，由 Main 决定归属与后续处理；不得自动 stash、清理、覆盖或提交来制造干净状态。

Task Contract 可复制以下模板；未明确授权的动作不能从历史合同继承：

```text
Task ID / 目标：
仓库绝对路径 / branch / 完整基线 HEAD：
唯一写者 / 工作区 / 写入范围 / Main QA 期间写入暂停安排：
必读规格 / 批准依据：
允许修改、新增、删除的范围：
禁止事项：默认禁止 git add、commit、push、tag；不得绕过限制。
任务特有限制（如不执行 Seed、迁移或数据库操作）：
验证项目 / 完成标准 / 风险边界：
交接要求：逐文件变化、完整 diff、测试与风险、Git 状态、Main QA 检查点。
提交方式：保留未提交改动，待 Main QA 后由 Main 手动暂存和 commit。
单任务例外：无；如有，填写 Main 明确授权原文、动作、文件范围及有效期。
```

## 3. 单写者与提交权限

- 同一工作区同一时刻只允许一个写者；Main 分配写者及范围，其他 Thread 只读。独立 worktree 也不自动获得并发写入或提交授权。
- Work 交接后停止写入，Main QA / 暂存 / commit 期间不得继续修改；REQUEST CHANGES 后经 Main 指定写者再修订。发现 HEAD、文件范围或归属发生意外变化，停止并报告。
- Work / Codex 默认禁止执行 **git add、git commit、git push、git tag**，也不得通过别名、脚本、GUI 或其他 Git 命令间接完成暂存、提交、推送、打标签。
- 测试通过、任务完成、Main 回复 APPROVE、历史自动提交规则，均不等于授权 Work 提交。完成时保留全部任务改动，报告后停止，等待 Main QA。
- 例外仅接受 Main 对**单个任务**明确授权，写清动作、文件范围、边界和有效期；不得跨任务继承，不豁免单写者、QA 或真实性要求。本任务无例外。

## 4. Delivery Report 模板

以下各项必须填写；无内容写“无”，未执行写“未执行”并说明原因。不能只给提交摘要或声称“工作区干净”。

```text
任务 ID / 实际完成范围 / 未完成项：
仓库 / branch / 开始与结束完整 HEAD / 任务基线：
状态：待 Main QA，未提交，非正式交付。
全部修改 / 新增 / 删除文件（含未跟踪文件）：
  每个文件：状态、路径、修改目的、核心逻辑或规则修改前 → 修改后。
  明确是否涉及代码、配置、Schema、迁移、数据及历史冻结记录。
验证：实际命令或操作、预期 / 实际结果、失败、未执行项、证据与限制。
风险：兼容性、回归风险、未解决问题、范围差异与 Deferred 状态。
Git：完整 git status --short --untracked-files=all、staged diff 状态、
  git diff --stat、未跟踪文件逐项清单及内容说明。
  注意：普通 git diff / diff stat 不包含未跟踪文件，须单独提供其内容或 diff。
审阅材料：完整可读 diff（含删除及新增文件），逐文件阅读顺序。
Main QA 检查点：需亲自理解 / 核对的变化、验证步骤及通过标准。
权限核对：是否执行 add / commit / push / tag；如有，列单任务授权及结果。
交接：停止写入，等待 Main 的 APPROVE / REQUEST CHANGES / REJECT。
```

## 5. Main QA、手动提交与正式交付

1. Main 阅读报告、逐文件 diff、测试证据与风险，理解文档和核心代码前后变化，完成必要 QA。
2. Main 给出 **APPROVE / REQUEST CHANGES / REJECT**。APPROVE 仅认可本次已审阅范围；REQUEST CHANGES 返回指定问题修订并重新报告；REJECT 保留现场等待 Main 处置，不自动回滚或删除文件。
3. APPROVE 后由 Main **亲自选择明确文件执行 git add**，检查 `git diff --cached`、`git diff --cached --check` 和状态，确认 staged diff 与 QA 范围一致，再手动创建 Conventional Commit。禁止混入其他任务或未经 QA 的内容。
4. QA 后若 HEAD 或内容发生变化，重新核对受影响范围并补充 QA。Main 记录最终 commit hash、文件范围与遗留改动，作为后续任务的正式基线。
5. **未经 Main QA + Main commit，不算正式交付**；有 APPROVE 但尚未 commit 仍是待提交状态。正式交付不自动代表里程碑关闭、学习验收通过或远程发布获批。

## 6. 状态与历史边界

| 状态 | 含义 |
| --- | --- |
| 已冻结 | 已批准的设计规则；不等于已实现或验证通过 |
| 已实施 | 已有实现，验证结论须指向实际执行证据 |
| 待设计 | 细节尚未形成批准规格，不以推测或默认值补齐 |
| Deferred | 已登记但不在当前实施范围，须明确批准才能纳入 |

当前 M1.3 Data Ready（22/22）依据[验收归档](../milestones/M1.3_ARCHIVE.md)，收尾归档仍待 Main 核对后正式关闭；REQ-001～007、ENG-001～008 继续全部 Deferred。

本协议只更新协作流程，不启动 M1.4 业务实现，不改变既有工程 / 审计 / 学习状态，不授权 Seed、迁移、数据库修改或推进 Backlog。历史文档中的“自动本地提交”仅保留为历史规则，自 M1.4 起由本协议及 Git 工作流 V1.1 取代。

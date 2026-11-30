# AGENT-S01-A-01 最终验收归档

| 项目 | 结果 |
| --- | --- |
| Main 最终裁决 | 已接受 S01-A 最终工程验收，确认工程提交 |
| Task 状态 | **DONE** |
| 验收及归档日期 | 2026-11-30（Asia/Shanghai） |
| 冻结规范 | [S01-A Implementation Specification V1.0](AGENT_S01_IMPLEMENTATION_SPEC.md)，DESIGN FROZEN，归档提交 `09225f9309b973da7fa6ef0786f4b838a3113c05` |
| 阶段 A 检查点 | `71162656a1ad7cda8c10705b43e1ee8fe2dc9dc9`，原 32 路径 |
| 最终工程提交 | `fbdb336f3c989059b6a7c0f4f36d01889c21455a`，11 个后续变更文件均在原白名单内 |
| 独立 Engineering QA | **PASS，EV-01～18 全部通过** |
| 正式 Ledger | **V3 r39**，上限 **12M/5T**，累计扣账 **10M/5T**，可用 **0M/0T** |
| 待验证 | **AT-17、AT-18 保持 NOT VERIFIED**，M1.4 整体关闭仍待 Goal QA |

独立 QA 在 `7116265` 上验证的工作区快照 SHA-256 为 `07f2ec2451deb14d4717bf940feb404711ded7c417fce17e2465caa28095e51d`，tracked diff SHA-256 为 `e0e0722c6644e426661c4db20913c5b1e97bb7715b4b95c23dacdb2147627ef2`。最终工程提交的文件内容和差异均与该快照一致。

## 阶段 A～D

| 阶段 | 已验收结果与历史记录 |
| --- | --- |
| A · P0～P6 | 完成 Native Python 两轮 Agent、固定工具、严格 DTO 与答案验证、CLI、Supervisor、Ledger 和 Trace。P6 复验覆盖默认外联阻断（含 spawn 子进程）、完整 SDK 消息契约及缺锁时 Fail Closed。检查点本地结果为 120 项 Agent、4 项环境测试通过。最终工程快照的完整离线 Agent 回归为 162 项通过。 |
| B · 正式初始化 | 原授权身份、正式路径和稳定锁下建立 V1 r0，初始上限 8M/3T。只读 `doctor` 和 `budget` 核验通过，connectivity 为 `NOT CHECKED`。阶段 B 消费 0M/0T。 |
| C · 工程真实实验 | Hello LLM、Hello Tool Calling 通过。初次 Engineer E2E 因 `PHASE_DENIED` 停止，Repair Reserve E2E 因 `DATA_SOURCE_UNAVAILABLE` 停止，两次均未发布业务答案。修复及就绪核验后，经 Main 另行授权，账本从 V1 r14 升级至 V2 r15，增单次工程分配 2M/1T，上限 10M/4T。该固定十月工程重跑获得正确结果，账本至 r23。EV-09、EV-14 的 Evaluator 字段读取随后离线修复，EV-16 交独立 QA 验证。 |
| D · 独立 Engineering QA | 初次启动因 QA-D-01 在真实调用前停止。修复后，独立离线复核验证了生产 IPC 的 Deadline 及 Worker 清理。恢复后的原 QA E2E 完成，EV-16 通过，EV-18 因缺少实际 `model` 证据保持 NOT VERIFIED。QA-D-02-A/B 的离线复核获 Main 接受后，门禁 1 补齐 V3 单次准入和完成事件耗时，门禁 2 原子升级至 V3 r31，门禁 3 完成服务就绪与清理核验。门禁 4 仅运行一次固定十月 QA E2E，最终 18/18 PASS，账本至 r39。 |

- **REV-02** 记录 SDK 与 Gateway 的可信传输和代理隔离，以及本次角色配置核验。
- **REV-05** 记录异常退出后的保守占用。旧 Engineer 有效预留及 Repair 不确定预留各 **1M**，均原样保留。
- **REV-08** 分别保留消费、客户端请求边界及远端响应证据。初次 Engineer Run 的工具记账没有对应的远端成功响应证据，维持原判定。

## 最终真实 E2E

用例 `EVAL-S01-A-001`，Run ID `run_0cdaa84db1dc4991aedb0b77a42845a5`。2026-11-30 16:52（Asia/Shanghai）执行一次，CLI 退出码 0，Supervisor 耗时 3,028 ms。固定查询期间为上海时间 `[2026-10-01T00:00:00+08:00, 2026-11-01T00:00:00+08:00)`，`scope={}`，单期。

> 2026 年 10 月已支付销售额为 ¥2,483,540.00，订单数为 369 笔。

结果与 [M1.3 独立诊断](../testing/M1.3_DIAGNOSTICS.json) 的 `monthly["2026-10"]` 实际订单数 369 及金额 248354000 分一致。Gateway 成功 DTO、模型最终 JSON 和中文展示相符。

| 门禁 | 结果 | 核验证据 |
| --- | --- | --- |
| EV-01 | PASS | 真实生产入口，供应商响应及正式 attempt 对应 |
| EV-02 | PASS | 首轮使用 `tool_choice=auto` |
| EV-03 | PASS | 首轮自主提出一个 `get_sales_metrics` |
| EV-04 | PASS | 工具参数只有合法 `currentPeriod` |
| EV-05 | PASS | 查询边界与上海十月独立预期一致 |
| EV-06 | PASS | Python 补 `scope={}`，单期且无 baseline |
| EV-07 | PASS | 固定 Gateway 路由实际返回 HTTP 200 |
| EV-08 | PASS | 完整 DTO、版本、单期关系、matching、warnings 和辅助 AOV 通过 |
| EV-09 | PASS | 工具业务值与 M1.3 独立诊断一致 |
| EV-10 | PASS | Assistant ToolCall 与 Tool Message 共享 `tool_call_id` |
| EV-11 | PASS | 第二轮收到实际工具结果的受控投影 |
| EV-12 | PASS | 第二轮无额外 ToolCall，未产生第三次模型请求 |
| EV-13 | PASS | 安全保存的原始最终 JSON 经独立严格解析，确认无重复键且恰含五个业务字段 |
| EV-14 | PASS | 最终答案与本次 Evidence、期间、币种、口径及渲染一致 |
| EV-15 | PASS | 本次 2M/1T，累计及各分配均在授权上限内 |
| EV-16 | PASS | 实际配置、权限、准入、期限及清理，与已验收的离线控制证据一致 |
| EV-17 | PASS | Supervisor 正常发布终态 `completed`，CLI 退出码 0 |
| EV-18 | PASS | 21 条有序 JSONL 事件，实际模型标识、耗时、attempt、outcome 和 Ledger revision 可独立关联 |

| EV-18 完成事件 | 开始 → 完成序号 | 实际 `model` / HTTP | `latencyMs` | outcome | Ledger revision |
| --- | --- | --- | ---: | --- | ---: |
| 首轮模型 | 4 → 5 | `deepseek-flash` | 1299 | succeeded | 34 |
| Gateway 工具 | 11 → 12 | HTTP 200 | 87 | succeeded | 37 |
| 第二轮模型 | 17 → 18 | `deepseek-flash` | 1226 | succeeded | 39 |

两轮 `model` 均取自供应商响应完成事件。EV-16 结合本次 20/14/60 秒期限内的正常运行及历史独立离线超期证据，历史完整 60 秒测试与生产路径缩短期限测试的覆盖边界按原报告保留。本轮未做超时注入。PostgreSQL、Gateway、控制器及 Worker 均已退出，55432、3001 无监听。无重试或额外探测。

## 最终预算与证据索引

Main 分开批准 V2 的一次性工程追加 2M/1T 和 V3 的一次性 QA 追加 2M/1T。门禁 4 使用 V3 r31 的 `qa_e2e_ev18_recheck`，生产 Supervisor 只将其绑定上述 Run。运行消耗 2M/1T，账本至 **V3 r39**。

| 固定分配 | 上限 | 已扣账 | 保留占用 | 可用 |
| --- | --- | --- | --- | --- |
| `hello_llm` | 1M/0T | 1M/0T | — | 0M/0T |
| `hello_tool_calling` | 1M/0T | 1M/0T | — | 0M/0T |
| `engineer_e2e` | 2M/1T | 1M/1T | 1M active | 0M/0T |
| `qa_e2e` | 2M/1T | 2M/1T | — | 0M/0T |
| `repair_reserve` | 2M/1T | 1M/1T | 1M uncertain | 0M/0T |
| `engineer_e2e_rerun` | 2M/1T | 2M/1T | — | 0M/0T |
| `qa_e2e_ev18_recheck` | 2M/1T | 2M/1T | — | 0M/0T |
| **合计** | **12M/5T** | **10M/5T** | **2M** | **0M/0T** |

下列路径以仓库外的正式任务目录 `AGENT-S01-A-01/` 为根。原始 Ledger、稳定锁、审计副本和 Trace 留在该受限目录。索引保存可核对的标识和哈希。

| 预算文件与版本 | SHA-256 |
| --- | --- |
| `budget/s01-a.json` · 门禁 4 前 V3 r31 | `2daa926163dcf85685996a7a0099516a50f40187ccc49ad8be5b3b0785dcd687` |
| `budget/s01-a.json` · 最终 V3 r39 | `e8943a70fa081de82da66e517528402ebf91465d1bbb8fc575394dde1ad13d59` |
| `budget/s01-a.v1-r14.pre-upgrade.json` | `41a4f1478a4ed21c3a2a25cd1d6ef94c62ed623e36fbc9435508d1c7906ac0f1` |
| `budget/s01-a.v2-r30.pre-upgrade.json` | `4b4df1816dfad163873c4a05fa28ee3575ebe80dab3a4cc5b9e44453854562a2` |

| `traces/` 文件名 | 当次结果 | SHA-256 |
| --- | --- | --- |
| `run_d08725d3c16f48d889747ae39e058292.jsonl` | Hello LLM 通过 | `f4c1c3ba436980af05e6a7089ea36d1e3cb8ba1866f81df9552d44432b45a551` |
| `run_78ddcb536afa499780e99cca7f1c30cb.jsonl` | Hello Tool Calling 通过 | `67f475900179f40d93c14854b7db641078dd432ababa818a59fe0d6eca89a511` |
| `run_add27c0eff0243e0a67a41d7de519cce.jsonl` | 首次 Engineer E2E · PHASE_DENIED | `f7da6920b605e15022587440f854aba428aa390dc16a19dcadfa43a50f91f5c4` |
| `run_e5ba799c6fd44cf3917ec596e9366720.jsonl` | Repair Reserve E2E · DATA_SOURCE_UNAVAILABLE | `f8a259c5f72da4af7bfce91152a0ef9233143efa0274473ce4e384c489c3ce09` |
| `run_78b8c20ea59d430ab1c68ff9a5cc8422.jsonl` | 工程重跑完成，独立验收留至 D | `652eb6f13d717a3d7fbd9dcc18f090b00aa5e65744ab3c4969b25a954e31d00e` |
| `run_a16bfb4aa87a4b41b27ac89408c531ef.jsonl` | 原 QA E2E 完成，EV-18 NOT VERIFIED | `c790dbea049603abebad4ef5bccc1c02b75cb81439374ef0a1e9fd6329a08d31` |
| `run_0cdaa84db1dc4991aedb0b77a42845a5.jsonl` | 最终 QA E2E · EV-01～18 PASS | `088d49142dcc3f337336b41ac99a70c3dcac84744fdff7849a26cc0753afafff` |

六份历史 Trace 与两份审计副本核对一致，稳定锁沿用原 inode。最终 QA 结论对应新 Run，原历史 Run 的结果和缺证状态按各自时点保留。

## 验收边界

- **AT-17 · NOT VERIFIED。** 待对正式数据做全局、区域、客户与商品的独立完整核算。
- **AT-18 · NOT VERIFIED。** 待取得正式固定 SELECT 的实际执行计划、BUFFERS 与耗时证据。两项均沿用 [M1.4-02 验收定义](TC-M1.4-02-IMPLEMENT-01.md#at-matrix)。
- 本次确认 S01-A 工程 Task DONE。M1.4 整体关闭仍待 Main + Chat Goal QA，完整 PRD S01、S01-B 及产品端到端验收另按其范围审查。
- 冻结规范及历史验收记录保留原时点。当前工程验收以本归档及 [Roadmap](../ROADMAP.md#s01-a-01-accepted) 为准。后续真实调用与任务由 Main 单独授权。

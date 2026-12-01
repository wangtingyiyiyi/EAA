# S01 Web 问答入口验收归档

2026-12-01，Main 在真实浏览器完成固定十月问答案例验收并确认通过。验收通过后关闭了本次启动的服务。

| 项目 | 记录 |
| --- | --- |
| 交付范围 | 经营分析工作台的问答入口、同源 `POST /api/analysis`、受控 Agent 执行与页面结果展示 |
| 工程提交 | `e86458cfbd8f1341f86b7c9ec5c890797bddca43`（`e86458c`），已推送至 `origin/main` |
| 验收执行 | Main 在真实验收页提交一次，耗时 2,102 ms，Trace 终态 `run.completed` |
| Run ID | `run_bcf18b9940af464499affc07d7e4ea47` |
| 业务范围 | 上海时区的 2026 年 10 月整体已支付订单，单期只读查询 |
| 待验证 | **AT-17、AT-18 保持 NOT VERIFIED**，M1.4 整体关闭仍待 Goal QA |

## 固定十月的实际结果

固定用例为「2026年10月的销售额是多少，有多少订单？」。查询期间为上海时间 `[2026-10-01T00:00:00+08:00, 2026-11-01T00:00:00+08:00)`。Run 于上海时间 **2026-12-01 11:15:47** 开始。

> 2026 年 10 月已支付销售额为 ¥2,483,540.00，订单数为 369 笔。

页面结果与销售工具响应一致，也与独立诊断 `monthly["2026-10"]` 的 **248354000 分**和 **369 笔**一致。[M1.3 独立诊断](../testing/M1.3_DIAGNOSTICS.json)

## 同一 Run 的 Trace 与扣账

Trace 共 **21 条事件**。以下完成事件和正式 Ledger 的三笔扣账按同一 Run 和 attempt 核对，结果均为 `succeeded`。

| Trace 序号 | 完成事件 | 实际结果 | 耗时 | Ledger revision |
| --- | --- | --- | --- | --- |
| 5 | 第一轮模型 | `deepseek-flash` | 942 ms | r52 |
| 12 | 销售工具 | `get_sales_metrics`，HTTP 200 | 74 ms | r55 |
| 18 | 第二轮模型 | `deepseek-flash` | 656 ms | r57 |

本次授权 `AGENT-S01-A-WEB-USER-ACCEPTANCE-01` 新增一次性分配 `web_s01_a_user_acceptance`。正式 Ledger 从 **V4 r48** 升级到 **V5 r49** 后开放 **2M/1T**，并绑定到上述 Run。验收完成时为 **V5 r57**，本次扣账 **2M/1T**，本次分配和全账本可用余额均为 **0M/0T**。全账本上限 **16M/7T**，累计扣账 **14M/7T**，另有历史预留占用 **2M**。

原始证据位于仓库外受限任务目录 `AGENT-S01-A-01/`。以下路径相对于该目录。V4 审计副本、历史分配、消费、预留及准入记录均保留。八份历史 Trace 的哈希核对一致，本次新增一份 Trace。

| 证据 | SHA-256 |
| --- | --- |
| `traces/run_bcf18b9940af464499affc07d7e4ea47.jsonl` | `1fd56232dcb0ede391f5812b8c4b3291ef08b5f7f14e332c3e862e5dfabc10db` |
| `budget/s01-a.json`（V5 r57） | `4a839a7da940b95035958fd1539cd73b0bc6e7530c23c20cc29605ad41044419` |
| `budget/s01-a.v4-r48.pre-upgrade.json`（V4 r48 审计副本） | `af638fec0f939300de6ed47c56c793a30010e9abba027aa7c03259d151ffb18b` |

## 验收边界

- 本次覆盖固定十月的单次真实 Web 问答。完整 PRD S01/S02/S03/S05 产品验收及 M1.4 Goal QA 按原范围进行。
- **AT-17 · NOT VERIFIED。** 正式数据的全局、区域、客户和商品独立核算仍待验证。
- **AT-18 · NOT VERIFIED。** 正式固定 SELECT 的执行计划、BUFFERS 与耗时仍待验证。[M1.4-02 验收定义](TC-M1.4-02-IMPLEMENT-01.md#at-matrix)
- S01-A 独立工程验收的 EV-01～18 PASS 和当时的 Ledger V3 r39 保留在原验收归档中。[AGENT-S01-A-01 最终验收](AGENT_S01_A_01_ACCEPTANCE.md) · [冻结实施规范 V1.0](AGENT_S01_IMPLEMENTATION_SPEC.md)

<a id="s01-b-web-accepted"></a>
## S01-B 相对时间 Web 验收

2026-12-01，Main 确认固定「本月销售额是多少？」真实 Web 验收通过。工程提交 `073beb503d847d3551e54423cbd2723d1040141b` 已推送到 `origin/main`。演示数据基准为北京时间 **2026-11-15 20:00**，查询区间为 `[2026-11-01 00:00, 2026-11-15 20:00)`。

页面显示已支付销售额 **¥1,557,228.00**、**257 笔订单**，与独立诊断一致。[M1.3 独立诊断](../testing/M1.3_DIAGNOSTICS.json)

页面、Trace 和 Ledger 共享 Run ID `run_d118a9c8dace461d983f98531461de7f`。Trace 终态为 `run.completed`，两轮模型调用和一次销售工具调用均成功，销售工具返回 HTTP 200。

正式 Ledger 从 **V5 r57** 原子升级至 **V6 r58**，为 `web_s01_b_acceptance` 增加一次性 **2M/1T**。同一 Run 实际扣账 **2M/1T**，结束于 **V6 r66**，本次分配余额 **0M/0T**。九份历史 Trace 和既有账本记录保留，本次新增一份 Trace。以下路径仍相对于外部受限任务目录 `AGENT-S01-A-01/`。

| 证据 | SHA-256 |
| --- | --- |
| `traces/run_d118a9c8dace461d983f98531461de7f.jsonl` | `55d459e06359c4eb8202ce7a8799e8371f8e8ca071e41bf5cc177641d3e10146` |
| `budget/s01-a.json`（V6 r66） | `1dd46c36301e1207605c84164f01aeeeb40441847f2b69f91fdea4611539772f` |
| `budget/s01-a.v5-r57.pre-upgrade.json`（V5 r57 审计副本） | `4a839a7da940b95035958fd1539cd73b0bc6e7530c23c20cc29605ad41044419` |

**AT-17、AT-18 仍为 NOT VERIFIED**。S01-A 冻结正文和各轮验收边界按原时点保存。

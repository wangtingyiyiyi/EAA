# TC-M1.4-02-IMPLEMENT-01 — Task Contract V1.0

> 当前交付状态（2026-11-24）：**M1.4-02 已由 Main 验收并提交，Task DONE**。正式实现提交 `da78e7804a63997ca6f88f9197de574c76fe7836`；验收、QA-01～05 关闭及保留项见 [Roadmap 当前记录](../ROADMAP.md#m14-02-accepted)。
>
> 后续交付更新（2026-11-24）：M1.4-03 已验收并提交 `74d5c4c`；Main 追加授权测试目录及 TS 修复后，标准 API 与全项目类型检查 PASS，R-02 已解决，见 [最新验收记录](../ROADMAP.md#m14-03-accepted)。AT-17/18 继续 NOT VERIFIED，M1.4 整体关闭仍待 Goal QA。
>
> 下文完整保留 2026-11-22 冻结原文，包括 R-01=A / R-02=A、当时七文件范围、不刷新 dist、暂停与未验证表述；它们记录原 Task 当时的批准边界，不改写历史，也不替代后续 Task 的当前授权。

## 2026-11-22 冻结记录（原文保留）

日期：2026-11-22（Asia/Shanghai）。冻结同步任务：TC-M1.4-02-FREEZE-SYNC-01。
设计依据：[M1.4-02 DESIGN V1.0](../architecture/M1.4_02_SALES_TOOLS_DESIGN_V1.md)。
设计状态：**DESIGN FROZEN / MAIN APPROVED；R-01=A/R-02=A 已关闭。**
实施状态：**IMPLEMENTATION NOT AUTHORIZED；当前暂停。**
本合同及对应设计已由提交 `80dabf4` 归档。文档归档不构成代码、数据库或 Git 写操作授权；只有 Main 明确恢复本任务并另行授权实施后，才可执行本合同。

## 1. 目标与非目标

实现两个 Node 只读业务工具 get_sales_metrics 和 analyze_sales_by_dimension。
交付固定参数化 SQL、可信上下文、同快照双期查询、逐单非空明细/头明细金额核验、三维度聚合、
区域零销售/DENSE_RANK/业务并列、TopN/remainder、Decimal/BigInt、错误与超时，以及独立测试。

不实施第三个工具、通用 SQL、HTTP、Agent/Python、LLM Loop、Web、完整 RBAC、Query Capability Catalog、
新指标/表/索引、Schema/迁移/Seed、正式数据修复、依赖升级或 TC-M1.4-03。
不修改 TC-01/FIX-01 公共类型和基础函数；不把本任务完成称为产品场景端到端通过。

## 2. 授权与前置门禁

实施必须同时满足：

1. 核对 Main 已批准的冻结 DESIGN 及本合同同步版本；R-01=A（本期金额 DESC DENSE_RANK）/R-02=A（七文件、不刷新 dist）已关闭，不重新解释或表决。
2. 按已接受的工程基准实施：statementTimeoutMs 默认 5000ms、可信整数 1000～30000ms，timeout=statementTimeoutMs+5000ms，maxWait=2000ms；同事务 RepeatableRead/READ ONLY/局部超时及第 5.2 节夹具方案。技术行为待验证，测试库有限写入须后续实施授权明确覆盖。
3. Main 单独发出 AUTHORIZE IMPLEMENTATION: TC-M1.4-02-IMPLEMENT-01；设计 APPROVED 不等于此授权。
4. Main 指定唯一写者并给出实施时的完整基线；本轮参考为 main/ef9b5201b6c539eda70a833a091cf0719a089c99。
5. 文档归档后如 HEAD 更新，使用 Main 明确指定的新基线；不自行假定参考 HEAD 永久不变。
6. 重新阅读 AGENTS/PROJECT_CONTEXT/协作协议/设计/本合同、实际 Schema/迁移/共享 DTO；检查分支、HEAD、全部工作区/暂存/未跟踪文件、worktree/stash/锁和并发状态。
7. 工作区有其他任务改动、文档尚未交接归属不清或目标文件已存在时停止，不覆盖、stash、清理或回退。
8. 已有依赖、Prisma Client 和已迁移专用 _test 数据库可用；需要下载、generate、迁移或服务配置变更时另授权。
9. 可信 datasetVersion/metricDefinitionVersion/calculationVersion 由 Main/服务端定义提供；测试 fixture 版本不能冒充正式元数据。

正式库核算及计划检查仍需单独的只读授权；未获得时跳过并将 AT-17/18 记为 NOT VERIFIED，不能自动豁免。
本合同中的测试库有限写入设计，只有在后续实施授权明确覆盖本合同并指定隔离数据库时才生效；本次同步不授予数据库连接或测试权限。

## 3. 精确七文件白名单

| 操作 | 路径 | 允许内容 |
| --- | --- | --- |
| NEW | apps/api/src/sales/repository.ts | Prisma 显式工厂、只读快照、固定 SQL、原始结果/逐单/全量核算、可信数据库错误分类、受控绑定 tx 适配器 |
| NEW | apps/api/src/sales/repository.test.ts | 固定模板/绑定、结果解码、精确排序/并列/remainder/对账、事务顺序和错误分类的隔离测试 |
| NEW | apps/api/src/sales/tools.ts | 两封闭业务入口、可信依赖注入、prepareAnalysis、既有 Decimal/DTO、安全错误组装 |
| NEW | apps/api/src/sales/tools.test.ts | fake Repository 工具测试、参数/权限/coverage 拒绝、SEC/CAP、错误和导入副作用 |
| NEW | apps/api/database-tests/sales-tools.test.ts | 专用 _test 真实 PostgreSQL 集成测试、固定夹具、回滚和实际事务/超时验证 |
| MODIFY | apps/api/package.json | 仅必要测试入口 scripts；依赖/版本不变，不借此更改指标或应用启动 |
| MODIFY | scripts/database.mjs | 原 db:test 入口加入销售集成文件、必要目标隔离与顺序执行；保留其他命令与原防护，不新增自动迁移/清理 |

R-02=A 已关闭：维持上述七文件，不刷新 shared dist；shared 标准 noEmit 与 API/shared 内存联合检查分列，标准 API 独立旧声明缺口持续披露。

禁止修改 packages/shared/src/sales.ts、任何 TC-01/FIX-01 文件、apps/api/src/database.ts/app.ts/index.ts、
Prisma/迁移、Seed、Agent、Web、其他脚本、lockfile、tsconfig、冻结设计、M1.3 证据和本合同/设计文档。
如需要第八个文件或新产物写入，先停止申请，不得把代码藏入配置、测试或动态生成物绕过白名单。

## 4. 单写者、Git 与工作区

Main 指定一个实施聊天为唯一写者；其他相关聊天只读。
实施前核对干净基线；进行中发现其他写入、HEAD 漂移或文件归属变化立即停止并保留现场。
Main QA/暂存/提交期间停止全部 Work 写入。REQUEST CHANGES 后需由 Main 指定修订写者和范围。

Work 禁止 git add/commit/push/tag/reset/stash/checkout/switch/clean 及任何等价 GUI/别名/间接 Git 写操作。
完成后保留未提交改动；Main QA 后由 Main 亲自选择文件、检查 staged diff 并手动提交。
APPROVE 不授予 Work 提交权限；未经 Main QA + Main commit 不算正式交付。

## 5. 数据库与权限边界

### 5.1 业务工具

所有业务读取由 Node Repository 执行，Prisma 管理连接和事务；模型只能提供已验证的业务 args。
Prisma RepeatableRead interactive transaction → 首条应用语句 READ ONLY → 事务局部 statement_timeout → 全部核算。
同次调用不得另开连接读取一侧结果或在失败后返回局部数据。
不使用 unsafe raw、模型 SQL、任意结构参数、通用查询入口、写入或修复函数。
默认 statementTimeoutMs=5000ms，可信配置整数范围 1000～30000ms；事务局部 statement_timeout。
Main 已接受的工程基准：Prisma timeout=statementTimeoutMs+5000ms，maxWait=2000ms；均待真实 PostgreSQL/Prisma 验证。
禁止复用 AGENT_TIMEOUT_MS 或更改 PostgreSQL 角色/全局配置。

### 5.2 专用测试库

- 仅 Main 指定、名称以 _test 结尾且与正式目标不同的既有数据库。
- 入口检查 URL、规范化连接身份，并在真实连接后核对 current_database/角色/地址/端口/schema；不输出凭据。
- 正式目标和测试目标即使 URL 写法不同仍可能是同库，必须拒绝等价目标。
- 测试夹具只在隔离事务内 INSERT/UPDATE/DELETE，不提交；不建表、不迁移、不重置、不清空、不运行 Seed。
- 每场景唯一标记、直接 await；已接受的待实施验证方案为 RepeatableRead 事务→创建夹具→切 READ ONLY→复用相同 Repository 查询核心→强制回滚→验证无业务夹具残留，详见 DESIGN 第 16.2 节。
- 夹具可见性、RO 切换和 Prisma 适配器均为 NOT VERIFIED，须在授权后先验证再扩展；实际行为不符立即停止并报告，不自行改变测试隔离策略，不得改用提交夹具或正式库。
- 异常场景隔离事务，强制回滚，finally 断开连接；检查标记行未残留，序列增长不当作业务残留。
- 保留原 40 项约束检查；数据库测试按序运行，避免固定大 ID 夹具并发碰撞。
- 生产事务包装器自身必须另外验证隔离/只读/期限，不能只验证绑定 tx 读取核心。

### 5.3 正式 Seed 数据

本任务不授权任何正式库写入、数据再生成、调参、清理或补数据。
正式只读核算/固定 SELECT 的 EXPLAIN (ANALYZE, BUFFERS) 必须另获 Main 授权；不执行独立 ANALYZE、DDL 或写入型计划。
允许的检查也须 READ ONLY、固定模板、独立预期和安全输出。
没有授权时不得用测试库结果代替正式库证据。

## 6. 实施顺序

1. 核对已批准冻结版本/七文件/R-01=A/R-02=A/单写者和独立实施、测试库授权；不重开已关闭决策。
2. 实现封闭 Repository 及两个工具入口，显式注入连接、policy 和可信 context，导入不连库。
3. 实现逐单门禁、完整聚合、排序/区域边界扩展、TopN remainder、DTO 和安全错误。
4. 先用独立手算/fake Repository 验证逻辑，再用专用 _test 验证真实 SQL、事务与实际错误形态。
5. 接通已有 API/DB 测试入口；运行回归和批准的类型检查方式。
6. 获得额外正式只读授权后，运行 AT-17/18；否则保留 NOT VERIFIED 并报告。
7. 核对全部文件/完整 diff/未跟踪/HEAD/暂存区，报告后停止；不进入下一任务。

## 7. 验收矩阵及原编号追溯

<a id="at-matrix"></a>

AT-01～AT-20 与 TC-M1.4-02-DESIGN-01 一一保持原职责，下表在原条目内合并 Main 决策；AT-21～AT-25 是新增强化项。
这些是未来实施验收，不是本轮静态审查结果；当前全部 **NOT VERIFIED**。

| ID | 原编号/来源 | 验收与独立证据要求 | 当前执行 |
| --- | --- | --- | --- |
| AT-01 | 原 AT-01 | 两工具使用既有校验/可信 context；非法 ID/真实时间/维度/排序/limit/未知字段拒绝，fake Repository 确认拒绝前未查询 | NOT VERIFIED |
| AT-02 | 原 AT-02 + SEC-01 | SQL 由固定模板选择且值绑定；无 unsafe raw/模型 SQL/动态结构；检查模板文本与绑定值而非仅搜关键词 | NOT VERIFIED |
| AT-03 | 原 AT-03 | PAID、paid_at 半开期间、订单区域快照正确；起点纳入、终点排除，非 PAID 不计，PAID 零金额仍匹配 | NOT VERIFIED |
| AT-04 | 原 AT-04 | coverage unknown/insufficient 在 DB 前失败；完整覆盖无交易为零、非伪造成功；空地区和零交易分布按设计 | NOT VERIFIED |
| AT-05 | 原 AT-05 | 单/双期指标、未舍入 AOV 差/率、零基线、零订单、零金额、超安全整数及超过单行 NUMERIC 范围的聚合精确，结果 JSON 不含原生 BigInt | NOT VERIFIED |
| AT-06 | 原 AT-06 + D-01/D-02/R-01 | 零销售区域保留；四种排序、稳定 ID、完整业务并列边界；rank 固定为本期金额 DESC DENSE_RANK，最高 rank=1，显示方向不改变 rank | NOT VERIFIED |
| AT-07 | 原 AT-07 + D-02 | customer 按订单头；多明细不倍增；双期单侧出现/零金额实体按 ID 并集；不注入从未交易客户 | NOT VERIFIED |
| AT-08 | 原 AT-08 + D-02 | product 按 line_amount；双期 ID 并集和单侧零补齐；不注入从未交易商品、不重定价 | NOT VERIFIED |
| AT-09 | 原 AT-09 | 零明细订单、单笔不一致、两笔正负差互抵都检出；每单及窗口 H=I，故障返回 RECONCILIATION_FAILED | NOT VERIFIED |
| AT-10 | 原 AT-10 | 完整维度分别与 H 对账；本期/基线/变化三重守恒；同一选中 ID 集合的 rows+remainder 精确相等；不先 LIMIT | NOT VERIFIED |
| AT-11 | 原 AT-11 | customer/product 各自对账，不能跨视角加总/称因果；不新增可误加总的商品订单数指标 | NOT VERIFIED |
| AT-12 | 原 AT-12 | 真实生产事务包装器与绑定 tx 核心分别证明 RR/RO/同 tx；一期或对账后失败均无半成功结果 | NOT VERIFIED |
| AT-13 | 原 AT-13 + D-03 | 真实 statement timeout、事务期限、连接/未知错误分别安全映射；P2028 不全部当超时，消息/堆栈/SQL/凭据不泄漏 | NOT VERIFIED |
| AT-14 | 原 AT-14 | 专用 _test 身份双重核对、正式库同目标拒绝、每场景回滚、无标记业务行残留；不自动迁移/清理 | NOT VERIFIED |
| AT-15 | 原 AT-15 | 标准 test:api 确实发现销售目录；原 37 项基础/健康回归保留并增加新用例；db:test 保留原 40 检查及新集成文件 | NOT VERIFIED |
| AT-16 | 原 AT-16 + R-02=A | 不刷新 shared dist；shared 标准 noEmit + API/shared 内存联合 noEmit；单列标准 API 独立旧声明缺口，不将联合通过混称独立通过，不豁免新增/其他类型错误 | NOT VERIFIED |
| AT-17 | 原 AT-17，需额外正式只读授权 | 从持久化正式数据独立核算全局=区域=客户=商品；历史预期 5/200/50、10588 单、28169 行、6678523300 分；不复用被测函数当唯一预期 | NOT VERIFIED |
| AT-18 | 原 AT-18，需额外正式只读授权 | 固定 SELECT 的实际执行计划/BUFFERS/耗时和有界查询数；不得因 Seq Scan 自动失败，不声称新 SLA 或执行写入型优化 | NOT VERIFIED |
| AT-19 | 原 AT-19 | 精确七文件；无额外源文件/依赖/Schema/Seed/历史证据变化；HEAD/Git 状态/完整新增内容/暂存区可复核 | NOT VERIFIED |
| AT-20 | 原 AT-20 | 新进程导入两模块不读凭据、不连接、不写文件、不启动 HTTP/CLI/服务，无 Seed CLI 传递依赖 | NOT VERIFIED |
| AT-21 | 新增，SEC-01/CAP-01 | 封闭注册表恰为两工具；execute_sql/run_query 和 sql/table/join/where/未知指标等结构参数拒绝且 Repository 零调用；不因用户要求 SQL 放宽 | NOT VERIFIED |
| AT-22 | 新增，D-03 | 默认 5000、边界 1000/30000 接受、越界/非整数/模型覆盖拒绝；maxWait=2000ms、callback timeout=statementTimeoutMs+5000ms 独立设置；真实期限子类及未知 P2028 均有证据 | NOT VERIFIED |
| AT-23 | 新增，D-04 | 合法且不等长的显式双期成功、explicit_periods；不误套 calendar 等长规则；重叠窗口按各自区间独立计入 | NOT VERIFIED |
| AT-24 | 新增，D-01/R-01 | 变化并列组与金额并列组不同的固定夹具；金额升降/变化升降均保持本期金额 DESC rank；limit=1/边界/全量/全零；ID 不打破业务并列；单期 null 变化不能进入 change 排序 | NOT VERIFIED |
| AT-25 | 新增，事务及七文件可执行性 | 按已接受基准验证 RR→夹具→RO→同 Repository 核心读取→强制回滚→无业务残留；生产 RO wrapper 单独验证；不同连接不能读未提交夹具；行为不符停止，不继续用坏事务或更改隔离策略 | NOT VERIFIED |

AT-21 的测试只证明 Node 工具边界；未来 Agent/HTTP/提示词入口是否遵守 SEC-01/CAP-01 属于后续独立验收，不在本轮标 PASS。
AT-06/24 的 rank 预期按已批准 R-01=A 固定为本期金额 DESC；合法路径产生 NULL 变化立即停止并交 Main，不自行编造 NULL 排序规则。

## 8. 验证入口和证据要求

以下是后续实施验证计划，本轮未执行：

- API：入口修订后在仓库根运行 TSX_DISABLE_CACHE=1 pnpm test:api，报告原 37 与新增测试的实际发现和结果。
- 数据库：经 Main 授权的测试库，运行 TSX_DISABLE_CACHE=1 pnpm db:test；不得调用 db:deploy、Seed 或 reset。
- shared：node node_modules/typescript/bin/tsc -p packages/shared/tsconfig.json --noEmit。
- API：按已批准 R-02=A，在内存生成 shared 两个声明文件并注入 API 编译器，联合 noEmit；不写 shared dist，交付完整可复现脚本。
- 标准 API 独立 typecheck 的真实结果单列；仅接受明确归因于旧 dist 声明的已知缺口，不能将联合通过写成独立通过，不能豁免新增/其他错误。
- 格式/范围：git diff --check、staged diff/status、未跟踪文件逐项内容、白名单和基线指纹核对。
- 正式核算/计划：只有单独只读授权后执行；日志脱敏，记录模板 ID/窗口/版本/环境和独立预期，不打印连接串。

测试采用独立手算夹具，不能让实现函数生成自己的唯一预期。
期限、快照、只读、隔离、金额守恒须有真实 PostgreSQL 证据，fake 测试不能替代。
全部条目标注 PASS/FAIL/NOT VERIFIED；未运行的命令和未覆盖边界如实说明。

## 9. 完成定义与 Delivery Report

实现完成须核心验收全部通过；AT-17/18 未获授权时报告未验证并由 Main 明确接受保留项，Work 不能自行豁免。
按已批准 R-02=A，标准 API 独立检查限制必须持续披露；未通过标准命令不写成标准命令 PASS。
任何未解决硬约束失败、实际金额不守恒、SQL 安全绕过或测试库隔离失败均不能推荐无条件验收。

交付报告必须包含：

1. 任务/授权、实际完成与未完成、开始结束上海时间、Main 批准的 R-01/R-02/事务配置。
2. 开始结束分支/完整 HEAD、全部 Git 状态、单写者、worktree/stash/锁/暂存区。
3. 七文件逐项新增/修改目的、核心逻辑前后变化、完整可读 diff 与新文件全文/可读完整内容。
4. AT-01～AT-25 实际命令、测试发现数量、真实输出/失败/未验证原因；新旧编号追溯不删除。
5. 测试库身份与正式库隔离证明、夹具回滚、生产只读授权及实际执行边界；不泄漏凭据。
6. 独立预期、金额/快照/超时证据、计划结果、类型检查两种口径和产物情况。
7. git diff --stat（不含未跟踪的局限）、完整未跟踪清单、超白名单检查、残留状态。
8. 风险、后续依赖、SEC/CAP 交接和 Main QA 检查点。

结果仅为待 Main QA 的未提交实现；Main 给出 APPROVE/REQUEST CHANGES/REJECT 后，仍由 Main 亲自暂存与 commit。

## 10. 停止条件

出现以下任一情形立即停止相关写入并报告，保留现场：

- 实际依据与 Main 冻结版本不一致、未获独立实施/测试库许可、正式只读检查没有单独授权却需要执行。
- 基线/并发/既存修改不明、文件不在白名单、要改 DTO/基础模块/Schema/迁移/依赖/冻结指标。
- 要安装/升级/下载、写入额外构建声明或更改白名单外配置；R-02=A 不允许刷新 shared dist。
- 要写正式库、提交夹具、迁移/重置/清空/Seed，或无法确认测试目标隔离。
- 实际只读/快照/期限识别方案不能满足设计，需换方案或扩大范围。
- 对账失败后试图修复数据、返回部分结果、浮点容差放行、动态 SQL 或扩大工具能力。
- 工具权限审批不可用或被拒绝，无法在批准范围内安全继续。

不得自行修改本合同消除停止条件、改变 Main 已冻结设计，不自动进入 TC-M1.4-03，不宣布 Main QA 通过、实施已授权或正式交付。
冻结同步时曾保留未提交文档等待 Main 独立 QA、手动归档并指定新干净基线；该归档步骤已由提交 `80dabf4` 完成。当前任务仍暂停，另获 Main 明确恢复、实施授权及新基线前不可执行本合同。

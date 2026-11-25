# AI Agent 原理与工程实践学习手册

**Enterprise Analytics Agent · Learning Handbook**

版本：V1.0

日期：2026-11-24

学习阶段：Agent S01

技术路线：原生 Python Agent Loop

---

## 目录

1. [Agent 核心认知](#01-agent-核心认知)
2. [大语言模型基础](#02-大语言模型基础)
3. [模型 API 与消息机制](#03-模型-api-与消息机制)
4. [Tool Calling 原理](#04-tool-calling-原理)
5. [原生 Agent Loop](#05-原生-agent-loop)
6. [多工具管理与动态发现](#06-多工具管理与动态发现)
7. [Agent 安全与可信边界](#07-agent-安全与可信边界)
8. [Agent S01 工程实践](#08-enterprise-analytics-agent-s01-工程实践)
9. [Agent 框架与高级技术](#09-agent-框架与高级技术)
10. [学习路线与知识自测](#10-学习路线与知识自测)
11. [持续学习记录](#11-持续学习记录)

---

## 01 Agent 核心认知

### 1.1 什么是 AI Agent？

AI Agent（人工智能智能体）是一个利用大语言模型进行决策，通过工具与外部环境交互，并完成特定任务的软件系统。

可以用以下简化公式理解：

**Agent = LLM + Tools + State + Execution Loop + Guardrails**

| 组成部分 | 中文含义 | 主要职责 |
|---|---|---|
| LLM | 大语言模型 | 理解、推理、决策和生成 |
| Tools | 工具 | 提供外部业务执行能力 |
| State | 状态 | 保存当前任务的执行信息 |
| Execution Loop | 执行循环 | 组织模型与工具之间的交互 |
| Guardrails | 安全护栏 | 控制执行权限、范围和风险 |

这是一种学习用的概念模型，并非所有 Agent 必须遵循的统一架构标准。

### 1.2 LLM 与 Agent 的区别

LLM 本身主要负责根据输入生成输出。

Agent 则将 LLM 与外部工具、状态管理和程序控制结合起来，使系统能够采取实际行动。

例如：

- LLM 可以理解“查询十月份销售额”这个问题。
- Agent 可以调用业务工具，获得真实销售额并回答问题。

拥有一个支持 Tool Calling 的模型，并不意味着已经拥有一个完整的 Agent。

### 1.3 为什么模型本身不会执行工具？

在客户端自定义 Function Calling 模式下，模型接收的是工具的名称、描述和参数结构，而不是实际函数代码。

模型输出工具调用请求，外部程序负责执行。

以 Enterprise Analytics Agent 为例：

1. DeepSeek 理解用户的销售问题。
2. DeepSeek 生成 get_sales_metrics 工具调用请求。
3. Python 解析并校验请求。
4. Python 通过 HTTP 调用 Node。
5. Node 查询 PostgreSQL。
6. Python 将结果回传模型。
7. 模型生成最终回答。

核心原则：

**模型负责提出行动，程序负责判断是否允许行动以及如何执行行动。**

某些模型平台提供托管工具，开发者不需要自行实现工具执行器，但模型推理与工具执行仍然存在职责上的区别。

### 1.4 Agent 知识体系

| 层级 | 学习领域 | 核心知识 |
|---|---|---|
| L1 | 模型基础 | LLM、Token、Inference |
| L2 | 模型交互 | Prompt、Messages、SDK |
| L3 | 工具调用 | Tool Calling、JSON Schema |
| L4 | Agent 执行 | Runtime、State、Loop |
| L5 | 工具管理 | Registry、Router、Catalog |
| L6 | 高级能力 | LangGraph、RAG、MCP |

S01 优先掌握 L1 至 L4，以及 L5 中的最小工具管理机制。

---

## 02 大语言模型基础

### 2.1 核心术语

| 英文术语 | 中文名称 | 含义 |
|---|---|---|
| LLM | 大语言模型 | 能够理解和生成语言、代码及结构化内容的模型 |
| Token | 词元 | 模型处理文本的基本单位 |
| Tokenizer | 分词器 | 将文本转换为 Token 的组件 |
| Tokenization | 分词 | 将文本转换为 Token 序列的过程 |
| Inference | 推理 | 使用训练完成的模型生成输出 |
| Context Window | 上下文窗口 | 模型一次能够处理的上下文容量 |
| Temperature | 温度参数 | 调节模型采样随机性的参数 |
| Hallucination | 模型幻觉 | 模型生成错误或缺乏依据的信息 |
| Model Provider | 模型供应商 | 提供模型及其服务的厂商 |

### 2.2 Token 与上下文窗口

模型处理的基本单位是 Token，而不是传统意义上的字或单词。

一次 Agent 请求可能包含：

- System Prompt
- User Message
- Assistant Message
- Tool Definitions
- Tool Results
- 历史消息

这些内容通常都会消耗输入 Token。

因此，工具数量、工具描述长度、对话历史长度以及工具返回的数据量，都会影响模型请求的上下文占用。

### 2.3 Temperature

Temperature 用于影响模型生成结果的随机性。

较低的 Temperature 通常使输出更加稳定，但不代表模型一定正确，也不能替代业务校验。

具体参数是否可用取决于所使用的模型。

### 2.4 模型幻觉

例如，用户询问十月份销售额，模型没有查询数据库，却直接回答销售额为 300 万元。

这种没有真实业务证据的回答不能作为可信经营分析结果。

企业 Agent 必须通过真实工具获取经营数据，并确保最终回答与工具结果一致。

---

## 03 模型 API 与消息机制

### 3.1 核心术语

| 英文术语 | 中文名称 | 含义 |
|---|---|---|
| API | 应用程序接口 | 应用程序之间的通信接口 |
| SDK | 软件开发工具包 | 封装 API 调用等操作的代码库 |
| Prompt | 提示词 | 提供给模型的任务、背景和规则 |
| System Prompt | 系统提示词 | 定义模型角色和行为规则 |
| Prompt Engineering | 提示词工程 | 设计、测试和优化模型输入 |
| Message | 消息 | 模型交互中的基本数据结构 |
| Chat Completion | 对话补全 | 根据输入消息生成下一条模型响应 |
| Stateless | 无状态 | 请求之间不会自动保留完整会话状态 |
| Streaming | 流式输出 | 分批返回生成内容 |
| Structured Output | 结构化输出 | 按指定数据结构生成结果 |

### 3.2 API 与 SDK 的区别

API 是模型服务提供的通信接口。

SDK 是开发者使用的代码库，用于简化 HTTP 请求、身份认证、响应解析等操作。

例如，可以使用 OpenAI Python SDK 调用支持兼容接口的模型服务。

SDK 不等于 Agent 框架。使用模型 SDK 仍然可以自行实现原生 Agent Loop。

### 3.3 Message Role

| Role | 来源 | 职责 |
|---|---|---|
| system | 应用程序 | 定义角色、规则与任务边界 |
| user | 用户 | 提出问题或任务 |
| assistant | 模型 | 返回回答或工具调用请求 |
| tool | 应用程序 | 返回实际工具执行结果 |

### 3.4 Messages List

Messages List 是 Agent 保存模型交互上下文的重要数据结构。

一次完整的工具调用通常形成以下消息顺序：

    System Message
        ↓
    User Message
        ↓
    Assistant Message（Tool Call）
        ↓
    Tool Message（Tool Result）
        ↓
    Assistant Message（Final Answer）

对于普通无状态 Chat Completions API，应用程序需要在后续请求中提供相关历史消息。

模型不会因为上一次请求执行过某个工具，就自动拥有该工具的完整执行结果。

---

## 04 Tool Calling 原理

### 4.1 核心术语

| 英文术语 | 中文名称 | 含义 |
|---|---|---|
| Tool | 工具 | Agent 可以使用的外部能力 |
| Tool Calling | 工具调用 | 模型提出工具调用请求的机制 |
| Function Calling | 函数调用 | 通过函数名称和参数描述工具调用 |
| Tool Definition | 工具定义 | 工具名称、描述及参数结构 |
| Tool Description | 工具描述 | 告诉模型工具能做什么 |
| Tool Schema | 工具结构定义 | 描述工具参数及其约束 |
| JSON Schema | JSON 结构规范 | 描述和校验 JSON 数据结构的标准 |
| Tool Implementation | 工具实现 | 实际执行工具的程序代码 |
| Tool Call | 工具调用请求 | 模型生成的调用信息 |
| Tool Arguments | 工具参数 | 模型生成的业务输入 |
| Tool Call ID | 工具调用标识 | 关联工具调用与执行结果 |
| Tool Result | 工具执行结果 | 工具执行后获得的数据 |
| Tool Message | 工具消息 | 将工具结果反馈给模型的消息 |
| Tool Choice | 工具选择模式 | 控制模型是否可以或必须调用工具 |

### 4.2 模型如何知道有哪些工具？

第一次请求模型时，Python 同时发送：

1. System Prompt。
2. User Message。
3. 可用工具定义。

模型根据用户问题、系统规则和工具描述选择工具。

模型不会主动扫描本地 Python 或 Node 源代码。

### 4.3 Tool Definition 示例

以下代码仅用于学习 Tool Calling 原理。参数不是项目实际 SalesQuery 契约。

    sales_tool = {
        "type": "function",
        "function": {
            "name": "get_sales_metrics",
            "description": "查询指定月份的销售额",
            "parameters": {
                "type": "object",
                "properties": {
                    "year": {
                        "type": "integer"
                    },
                    "month": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 12
                    }
                },
                "required": ["year", "month"],
                "additionalProperties": False
            }
        }
    }

工具定义只描述工具能力，不包含实际数据库查询代码。

JSON Schema 可以表达参数约束，但模型输出仍然需要程序进行运行时校验。

### 4.4 第一次模型请求

    messages = [
        {
            "role": "system",
            "content": "你是一名销售分析助手。"
                       "必须使用真实业务数据。"
        },
        {
            "role": "user",
            "content": "2026年10月销售额是多少？"
        }
    ]

    response = client.chat.completions.create(
        model=MODEL_NAME,
        messages=messages,
        tools=[sales_tool],
        tool_choice="auto"
    )

其中：

- messages 提供用户问题与执行上下文。
- tools 提供可用工具定义。
- tool_choice 控制模型的工具调用行为。

### 4.5 Tool Choice

| 模式 | 含义 |
|---|---|
| auto | 模型自主判断是否调用工具 |
| none | 禁止模型调用工具 |
| required | 要求模型至少调用一个工具 |
| 指定工具 | 要求模型调用指定工具 |

不同模型供应商和模型版本支持的选项可能不同。

S01 建议采用 auto，以验证真实的模型工具决策能力。

### 4.6 模型返回 Tool Call

示例响应：

    {
      "role": "assistant",
      "tool_calls": [
        {
          "id": "call_001",
          "type": "function",
          "function": {
            "name": "get_sales_metrics",
            "arguments": "{\"year\":2026,\"month\":10}"
          }
        }
      ]
    }

此时模型只生成了工具调用请求。

数据库尚未被查询。

### 4.7 Tool Registry 与 Dispatcher

Tool Registry 保存工具名称与实际执行函数之间的映射关系。

    tool_registry = {
        "get_sales_metrics": get_sales_metrics
    }

Tool Dispatcher 解析模型返回的工具调用请求，并调度对应函数。

    import json

    name = tool_call.function.name
    arguments = json.loads(
        tool_call.function.arguments
    )

    if name not in tool_registry:
        raise ValueError("Unknown tool")

    # 实际工程必须先校验参数和执行权限
    result = tool_registry[name](**arguments)

最后一行代码才真正触发工具执行。

这只是机制示例，不是可以直接用于生产的完整安全实现。

### 4.8 Tool Result

假设工具返回以下教学数据：

    {
      "sales_amount": "2856000.00",
      "currency": "CNY"
    }

该金额为虚构示例，不代表项目实际销售额。

### 4.9 Tool Message

Python 将工具执行结果包装为 Tool Message。

    messages.append({
        "role": "tool",
        "tool_call_id": "call_001",
        "content": json.dumps(result)
    })

在追加 Tool Message 之前，还必须保留模型返回的原始 Assistant Tool Call Message。

Tool Call ID 用于关联请求和结果。

如果模型同时调用同一个工具两次，仅凭工具名称无法区分对应结果。

### 4.10 第二次模型请求

Python 再次向模型发送完整的相关消息历史。

    response = client.chat.completions.create(
        model=MODEL_NAME,
        messages=messages,
        tools=[sales_tool],
        tool_choice="auto"
    )

模型根据工具结果生成回答。

示例：

“2026 年 10 月的销售额为 285.60 万元。”

这是理想成功路径：两次模型请求、一次工具调用。

实际模型也可能请求更多工具、返回错误或直接回答，因此需要 Agent Loop 进行控制。

---

## 05 原生 Agent Loop

### 5.1 核心术语

| 英文术语 | 中文名称 | 含义 |
|---|---|---|
| Agent Runtime | Agent 运行时 | 管理模型、工具和执行流程的程序 |
| Agent Loop | Agent 循环 | 重复执行模型决策与工具反馈 |
| State | 状态 | 保存当前任务的运行信息 |
| Tool Executor | 工具执行器 | 实际执行工具的组件 |
| Tool Dispatcher | 工具调度器 | 校验并调度对应工具 |
| Orchestration | 编排 | 组织多个执行组件之间的协作 |
| Termination Condition | 终止条件 | 判断任务何时结束 |
| Max Steps | 最大执行步数 | 防止无限循环 |
| Guardrails | 安全护栏 | 限制模型与工具执行行为 |
| Timeout | 超时 | 限制操作执行时间 |
| Multi-step Agent | 多步骤智能体 | 根据中间结果继续决策的 Agent |

### 5.2 Agent Loop 执行流程

    START
      ↓
    初始化 Messages
      ↓
    请求 LLM
      ↓
    是否存在 Tool Call？
      ├── 是
      │    ↓
      │  校验工具名称及参数
      │    ↓
      │  执行工具
      │    ↓
      │  保存 Tool Result
      │    ↓
      │  更新 Messages
      │    ↓
      │  再次请求 LLM
      │
      └── 否
           ↓
         校验最终回答
           ↓
          END

### 5.3 原生 Python Loop 示例

    messages = [
        system_message,
        user_message
    ]

    for _ in range(max_steps):

        response = call_llm(
            messages=messages,
            tools=available_tools
        )

        assistant_message = (
            response.choices[0].message
        )

        messages.append(assistant_message)

        if not assistant_message.tool_calls:
            return validate_final_answer(
                assistant_message.content
            )

        for tool_call in assistant_message.tool_calls:

            result = dispatch_tool(tool_call)

            messages.append({
                "role": "tool",
                "tool_call_id": tool_call.id,
                "content": serialize(result)
            })

    raise AgentLimitExceeded()

以上是概念性伪代码，其中模型调用、序列化、参数校验、错误处理及最终回答校验需要独立实现。

### 5.4 State 中可以保存什么？

- Messages List。
- 当前执行步数。
- 已执行的工具调用。
- 工具执行结果。
- 当前任务状态。
- 超时与错误信息。
- 必要的执行追踪信息。

State 不等于长期 Memory。

S01 可以只使用单次任务内的内存状态，不需要引入数据库持久化。

### 5.5 Agent 如何结束？

正常结束：模型不再请求工具，并返回满足业务要求的最终回答。

异常结束：

- 超过最大执行步数。
- 超过工具调用次数限制。
- 模型 API 请求失败。
- 工具执行失败。
- 参数不合法。
- 超过任务执行期限。
- 缺少生成可信回答所需的业务证据。

模型没有返回 Tool Call，并不必然代表任务成功。

---

## 06 多工具管理与动态发现

### 6.1 核心术语

| 英文术语 | 中文名称 | 含义 |
|---|---|---|
| Tool Registry | 工具注册表 | 管理工具定义及执行函数映射 |
| Tool Selection | 工具选择 | 模型从候选工具中选择工具 |
| Tool Routing | 工具路由 | 筛选提供给模型的候选工具 |
| Tool Router | 工具路由器 | 实现候选工具筛选的组件 |
| Tool Catalog | 工具目录 | 管理工具描述、分类及版本等信息 |
| Full Tool Exposure | 全量工具暴露 | 将当前允许使用的全部工具提供给模型 |
| Dynamic Tool Discovery | 动态工具发现 | 根据任务动态发现相关工具 |
| Embedding | 向量嵌入 | 将信息转换为数值向量 |
| Semantic Search | 语义检索 | 根据语义相关性搜索信息 |
| Top-K | 前 K 项 | 选择排序最靠前的 K 个结果 |
| Allowlist | 白名单 | 明确允许使用的工具集合 |

### 6.2 是否每次都需要发送全部工具？

工具数量较少时，可以将所有当前允许使用的工具定义一起发送给模型。

例如：

    tools = [
        sales_metrics_schema,
        dimension_analysis_schema
    ]

模型根据用户问题选择其中一个或多个工具。

注意：

发送的是工具定义，不是源代码，也不是所有工具的执行结果。

对于普通无状态模型 API，如果希望模型在下一轮继续选择工具，通常需要再次提供对应工具定义。

### 6.3 工具数量过多的问题

工具数量增长可能导致：

- 输入 Token 增加。
- 模型请求成本增加。
- 推理延迟增加。
- 上下文空间被占用。
- 相似工具之间的选择混淆。
- 不必要的工具能力暴露。

例如，假设每个工具定义平均占用 300 Token，一次 Agent 任务需要三次模型请求。

| 工具数量 | 单次工具 Token | 三次请求合计 |
|---:|---:|---:|
| 1 | 300 | 900 |
| 10 | 3,000 | 9,000 |
| 100 | 30,000 | 90,000 |
| 仅筛选 3 个 | 900 | 2,700 |

以上仅为理论估算，不包含其他消息、工具结果及缓存机制。

### 6.4 Tool Routing

当系统拥有大量工具时，可以先筛选候选工具，再提供给模型。

    用户问题
        ↓
    Tool Router
        ↓
    候选工具集合
        ↓
    LLM Tool Selection
        ↓
    Tool Dispatcher
        ↓
    Tool Execution

常见路由方式：

| 方式 | 原理 |
|---|---|
| 规则路由 | 根据明确的业务上下文筛选 |
| LLM Router | 使用模型判断业务领域 |
| Embedding 检索 | 根据工具描述的语义相关性筛选 |
| 权限筛选 | 根据可信身份和授权范围过滤 |
| 状态筛选 | 根据 Agent 当前执行阶段筛选 |

工具路由也可能错误地排除必要工具，因此需要结合实际场景评估。

### 6.5 Dynamic Tool Discovery

大型系统可以提供一个专门用于发现工具的能力。

例如：

    search_tools(query: str)

模型首先请求搜索相关工具。

Python 从 Tool Catalog 中查找匹配项，再将候选工具定义加入下一次模型请求。

这种方式不要求模型一开始就了解整个系统的所有工具。

### 6.6 四个容易混淆的组件

| 组件 | 解决的问题 |
|---|---|
| Registry | 系统注册了哪些工具？ |
| Router | 哪些工具应该提供给模型？ |
| LLM Selection | 当前任务应该调用哪个工具？ |
| Dispatcher | 该工具是否允许执行，以及如何执行？ |

工具筛选不能替代执行权限校验。

### 6.7 本项目的渐进式方案

| 阶段 | 工具管理方式 |
|---|---|
| Agent S01 | 最小静态 Registry 和 Dispatcher |
| V1 多工具阶段 | 提供当前已开放的少量工具 |
| 未来多业务领域 | 根据需要引入 Tool Router |
| 大规模工具平台 | 根据实际需求建设 Catalog 和动态发现 |

当前不提前建设通用工具管理平台。

---

## 07 Agent 安全与可信边界

### 7.1 核心原则

模型生成的内容属于不可信输入。

模型可以提出业务查询请求，但不能自行决定系统授权范围。

### 7.2 职责划分

| 职责 | LLM | Python Agent | Node |
|---|---|---|---|
| 理解用户问题 | 是 | — | — |
| 选择工具 | 是 | — | — |
| 生成业务参数 | 是 | — | — |
| 调度工具 | — | 是 | — |
| 管理消息状态 | — | 是 | — |
| 注入可信业务上下文 | — | — | 是 |
| 执行数据库查询 | — | — | 是 |
| 精确计算业务指标 | — | — | 是 |
| 组织自然语言回答 | 是 | — | — |

### 7.3 模型可控制的内容

- 当前允许使用的工具选择。
- 查询时间范围。
- 工具契约允许的业务参数。

### 7.4 模型不可控制的内容

- 数据库凭据。
- 内部 Bearer Token。
- 用户可信身份。
- 系统授权范围。
- 数据集版本。
- 数据覆盖范围。
- 任意 SQL。
- 任意 HTTP 请求地址。

### 7.5 必要的 Guardrails

1. 工具名称白名单。
2. 参数结构与业务语义校验。
3. 可信身份及权限控制。
4. 模型与工具调用超时。
5. 最大循环次数和工具调用次数。
6. 凭据隔离与日志脱敏。
7. 工具异常安全处理。
8. 最终回答与真实业务结果一致性检查。

System Prompt 可以引导模型，但不能作为唯一的安全控制手段。

---

## 08 Enterprise Analytics Agent S01 工程实践

### 8.1 当前工程基础

M1.4 已建设销售分析工具及受控的跨进程调用入口。

S01 的任务是将这些业务执行能力与真实模型连接起来。

目标不是重新实现销售查询，而是实现真实 Agent 闭环。

### 8.2 S01 执行链路

    用户自然语言
          ↓
    Python Agent Runtime
          ↕
    DeepSeek LLM
          ↓
    Tool Dispatcher
          ↓
    Node HTTP Gateway
          ↓
    get_sales_metrics
          ↓
    PostgreSQL
          ↓
    Tool Result
          ↓
    Python → LLM
          ↓
    最终自然语言回答

### 8.3 S01-A：固定月份查询

示例问题：

“2026 年 10 月的销售额是多少？”

验证：

- 模型识别用户意图。
- 模型生成真实 Tool Call。
- Python 解析合法业务参数。
- Node 执行真实数据库查询。
- 模型依据工具结果回答。
- 金额和统计期间与独立预期一致。

### 8.4 S01-B：相对时间查询

示例问题：

“本月销售额是多少？”

除上述能力外，还需要理解：

- 相对时间表达。
- 可信分析参考时间。
- 数据覆盖范围。
- 数据截止时间。
- 完整月份与部分月份的区别。

固定月份查询成功，不代表相对时间查询已经正确支持。

### 8.5 S01 技术路线

| 技术决策 | 当前方案 | 状态 |
|---|---|---|
| Agent 实现 | 原生 Python Agent Loop | 已确认 |
| LangChain | 暂不引入 | 已确认 |
| LangGraph | 暂不引入 | 已确认 |
| 模型供应商 | DeepSeek | 建议 |
| 模型 SDK | OpenAI Python SDK | 建议 |
| Tool Choice | auto | 建议 |
| 首个工具 | get_sales_metrics | 建议沿用 |
| Tool Registry | 最小静态映射 | 建议 |
| Tool Router | 暂不建设 | 建议 |
| 运行入口 | Python CLI | 待确认 |
| 业务范围 | 固定月份及相对月份 | 待确认 |

### 8.6 建议模块划分

    apps/agent/
      app/
        config.py
        llm.py
        agent.py
        cli.py
        tools/
          sales.py
      tests/
      pyproject.toml
      uv.lock

| 模块 | 职责 |
|---|---|
| config.py | 配置与凭据管理 |
| llm.py | 模型 API 调用 |
| agent.py | Agent Loop 与状态管理 |
| tools/sales.py | 工具定义、参数校验及 HTTP 执行 |
| cli.py | 终端运行入口 |
| tests | 确定性测试与异常验证 |

以上为学习用的建议结构，不是已批准的文件白名单。

### 8.7 工程验证方式

**确定性测试**

使用 Mock 模型和受控工具响应，验证消息管理、参数校验、异常处理及循环终止。

**真实 Smoke Test**

使用真实模型、真实 Node 服务和真实 PostgreSQL 数据完成 S01 查询。

两种验证不能互相替代。

---

## 09 Agent 框架与高级技术

### 9.1 核心术语

| 英文术语 | 中文名称 | 含义 |
|---|---|---|
| LangChain | LLM 应用框架 | 提供模型、工具、检索及 Agent 开发能力 |
| LangGraph | Agent 编排框架 | 通过状态图组织执行流程 |
| StateGraph | 状态图 | 描述状态和执行路径的抽象 |
| Node | 节点 | 图中的执行单元 |
| Edge | 边 | 节点之间的连接 |
| Conditional Edge | 条件边 | 根据状态决定下一节点 |
| ReAct | 推理与行动 | 将推理、行动和观察结合的方法 |
| Planner | 规划器 | 将复杂任务分解为多个步骤 |
| Reflection | 反思机制 | 评估已有结果并尝试改进 |
| Memory | 记忆 | 保存并使用历史信息 |
| Checkpoint | 检查点 | 保存执行状态以支持恢复 |
| RAG | 检索增强生成 | 检索外部知识后结合模型生成回答 |
| MCP | 模型上下文协议 | 标准化连接工具、资源等外部能力 |
| Multi-Agent | 多智能体 | 多个 Agent 分工与协作 |
| Observability | 可观测性 | 通过日志、指标和追踪了解运行情况 |
| Tracing | 执行追踪 | 记录任务中的调用链及执行关系 |
| Evaluation / Eval | 评估 | 衡量模型及 Agent 的实际表现 |

### 9.2 原生 Agent 与 LangGraph 的对应关系

| 原生 Python | LangGraph |
|---|---|
| Messages List | Graph State 中的消息状态 |
| 模型调用函数 | Model Node |
| 工具执行函数 | Tool Node |
| if / else | Conditional Edge |
| while / for | 图中的循环路径 |
| return | END |
| 状态持久化 | Checkpoint |
| 自定义流程 | StateGraph |

以上是概念对应关系，并非实现上的完全等价。

### 9.3 为什么先学习原生 Agent？

Agent 框架可以帮助开发者封装模型接入、工具执行、状态管理和流程编排。

但在尚未理解底层机制时，直接使用框架可能导致开发者只会使用接口，而无法解释实际执行过程。

本项目先采用原生 Python，掌握：

- 模型请求的真实结构。
- Tool Calling 的实际返回值。
- Tool Result 的回传机制。
- Messages 的维护方式。
- Agent Loop 的运行与终止。
- 工具执行的安全边界。

之后再根据真实工程需求学习和引入框架。

### 9.4 后续学习方向

完成单工具 S01 后，逐步研究：

- 多工具自主选择。
- 根据中间结果继续执行的多步骤 Agent。
- LangGraph 状态图编排。
- Agent 执行追踪与评估。
- SSE 流式事件。
- MCP 标准化工具接入。
- RAG 与长期记忆。
- 多智能体协作。

学习这些技术不代表它们已经纳入当前 V1 实施范围。

---

## 10 学习路线与知识自测

### 10.1 第一阶段：Hello LLM

目标：完成第一次真实模型请求。

- [ ] 理解 LLM、Token 和 Context Window。
- [ ] 理解 API 与 SDK 的区别。
- [ ] 理解 System Prompt 和 User Message。
- [ ] 理解 Chat Completion 与无状态请求。
- [ ] 能够阅读模型原始 Response。

### 10.2 第二阶段：Hello Tool Calling

目标：观察模型真实生成 Tool Call。

- [ ] 理解 Tool Definition 与 Tool Implementation。
- [ ] 理解 JSON Schema。
- [ ] 理解 Tool Call 与 Tool Arguments。
- [ ] 理解 Tool Choice。
- [ ] 能够独立编写简单工具定义。
- [ ] 能够解释模型如何选择工具。

### 10.3 第三阶段：Hello Tool Execution

目标：执行真实 Node 业务工具。

- [ ] 理解 Tool Registry。
- [ ] 理解 Tool Dispatcher。
- [ ] 理解 Tool Executor。
- [ ] 理解 Tool Result。
- [ ] 理解参数校验与可信权限边界。
- [ ] 能够解释 Python 与 Node 的职责区别。

### 10.4 第四阶段：Hello Agent

目标：完成原生 Agent Loop。

- [ ] 理解 Agent 与 LLM 的区别。
- [ ] 理解 Agent Runtime。
- [ ] 理解 Messages List 与 State。
- [ ] 理解 Tool Message 与 Tool Call ID。
- [ ] 理解 Agent Loop 与终止条件。
- [ ] 理解超时和最大调用次数。
- [ ] 能够独立解释完整 S01 执行链路。
- [ ] 能够尝试编写最小原生 Agent。

### 10.5 第五阶段：多工具与框架进阶

- [ ] 理解 Tool Selection 与 Tool Routing。
- [ ] 理解 Tool Catalog 与动态工具发现。
- [ ] 理解多步骤 Agent。
- [ ] 理解 ReAct。
- [ ] 理解 LangChain 与 LangGraph 的区别。
- [ ] 理解 StateGraph、Node、Edge 和 Conditional Edge。
- [ ] 理解 Checkpoint、Tracing 和 Eval。

### 10.6 知识自测题

1. LLM 与 Agent 有什么区别？
2. 为什么模型不会直接执行本地 Python 函数？
3. 第一次模型请求为什么需要传入 tools？
4. Tool Definition 与 Tool Implementation 有什么区别？
5. JSON Schema 能否替代运行时参数校验？
6. Tool Call 与 Tool Result 有什么区别？
7. 为什么 Tool Message 需要 Tool Call ID？
8. 为什么第二次模型请求需要保留原始 Assistant Message？
9. Agent Loop 如何判断任务结束？
10. 为什么模型没有返回 Tool Call 不一定代表任务成功？
11. 工具数量过多会产生什么问题？
12. Tool Registry、Router 和 Dispatcher 有什么区别？
13. 为什么 Python 不应直接连接项目数据库？
14. 为什么 System Prompt 不能替代权限校验？
15. LangGraph 与原生 Agent Loop 有什么关系？
16. 如何证明 S01 使用了真实模型和真实业务数据？
17. 为什么固定月份查询成功不代表“本月”查询一定正确？
18. 为什么 Mock 测试与真实 Smoke Test 不能互相替代？

能够脱离文档、结合实际项目源码回答这些问题，是 S01 学习阶段的重要目标。

---

## 11 持续学习记录

### 11.1 文档版本记录

| 版本 | 日期 | 内容 |
|---|---|---|
| V1.0 | 2026-11-24 | Agent 基础、Tool Calling、原生 Loop、多工具管理与 S01 学习路线 |

### 11.2 后续章节预留

- V1.1：真实模型 API 请求与响应源码解析。
- V1.2：真实 Tool Calling 请求与响应解析。
- V1.3：S01 原生 Agent Loop 源码导读。
- V1.4：多工具 Agent 与 S05 实践。
- V2.0：LangGraph 原理与框架实践。
- 后续专题：MCP、RAG、Memory、Evaluation。

以上版本安排仅作为学习文档维护建议。

### 11.3 学习笔记模板

学习日期：

对应工程阶段：

学习主题：

相关源码：

新掌握的概念：

仍然存在的疑问：

实际运行与观察结果：

能够独立复述的知识：

下一步学习目标：

---

## 核心知识总结

模型负责理解与决策。

Tool Definition 告诉模型有哪些可用能力。

Tool Call 表达模型希望执行的行动。

Tool Dispatcher 校验并调度实际工具。

Tool Result 提供真实的外部执行结果。

Messages 和 State 保存执行上下文。

Agent Loop 将模型决策与工具执行连接起来。

Guardrails 确保整个执行过程处于受控边界内。

**先掌握 Agent 的原生运行机制，再学习 Agent 框架。**

**先理解原理，再使用抽象；先完成真实闭环，再扩展系统能力。**

---

资料基础：Enterprise Analytics Agent 项目 2026-11-24 Agent S01 系列技术讨论。

本文档用于个人持续学习，不替代项目正式 PRD、ADR、工程契约、实施授权及验收证据。

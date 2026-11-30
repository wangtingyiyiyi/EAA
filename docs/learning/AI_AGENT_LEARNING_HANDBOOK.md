# AI Agent 原理与工程实践学习手册

**Enterprise Analytics Agent · Learning Series · V2.1 · 2026-11-25**

> 2026 年 10 月的销售额是多少，有多少订单？

设想屏幕上已经出现一个金额。你还需要知道：是谁查的，查了哪个月，这笔金额能不能从数据库独立核对？这本手册从一个只会接收这句话的 Python 程序开始。每当程序遇到一个答不了的问题，就保留上一步已经得到的能力，再加一小段代码。

| 顺序阅读 | 程序在这一篇得到什么 | 读完观察什么 |
|---|---|---|
| [00　先看一个答不上来的问题](#v0) | V0 保存用户问题 | 问题里并没有销售记录 |
| [01　Hello LLM](#v1) | V1 把问题送给模型，读懂回复 | 一次独立推理究竟返回什么 |
| [02　Hello Tool Calling](#v2) | V2 让模型提出查询 | 名称、参数和调用 ID |
| [03　Hello Tool Execution](#v3) | V3 让获准的请求抵达业务服务 | 第一份可核验的业务事实 |
| [04　Hello Agent](#v4) | V4 把事实送回模型 | 两次模型请求如何成为一次任务 |
| [05　Controlled Agent](#v5) | V5 限制执行并核对答案 | 哪些情况必须停止 |
| [06　Execution & Evaluation](#v6) | V6 让一次运行接受复核 | 同样的答案为什么有时通过、有时失败 |
| [07　从单工具查询到多步分析](#v7) | V7 根据中间结果决定是否再查 | 什么时候增加工具或框架才有价值 |

V0–V7 是同一教学程序的演进编号。阅读代码时沿用前文的函数与消息；涉及模型客户端、业务校验或日志设施的省略处会说明约定。查概念可用[知识地图](#foundations)和[核心术语](#terms)，对数据可用[完整报文](#wire)和[源码索引](#code-map)，复习可用[学习路线与知识自测](#review)。

<a id="v0"></a>

## 00　为什么模型答得出来，我们仍然不能相信它？

```python
QUESTION = "2026年10月的销售额是多少，有多少订单？"
```

**EXAMPLE · V0**　此时程序只有一个字符串。它足以指出指标和月份，却不包含订单、支付时间或金额。即使有人立刻报出一个恰好正确的数字，也无法从这段程序还原数字的来源。

### 从 AI 的研究领域到一个能行动的程序

**THEORY**　人工智能（AI）是研究机器怎样完成感知、推理、决策等任务的领域。机器学习从数据中学习规律，深度学习用多层神经网络表示这些规律，大语言模型（LLM）是其中一类处理语言与序列的模型。把模型放进应用之后，还可以由程序赋予它工具、状态和停止条件。下面两条关系分别表示「属于哪一类」与「由什么组成」。

```mermaid
flowchart LR
    AI[人工智能] -->|包含| ML[机器学习]
    ML -->|包含| DL[深度学习]
    DL -->|训练出的一类模型| LLM[大语言模型]
    LLM -->|提供推理能力| App[LLM 应用]
    App -->|按观察选择行动| Agent[本项目的 LLM Agent]
    RT[Runtime、工具、状态、执行边界] -->|参与组成| Agent
```

只把销售提问送给模型并显示文本，已经构成 LLM 应用。加入可调用的销售工具后，还要有程序读取行动提议、执行查询、回传结果并据此继续或结束，才构成这里讨论的 Agent。一个确定性的报表服务则可以直接按参数查库；是否使用 LLM，取决于任务是否需要理解自然语言或选择行动。

**PROJECT**　项目已经有一个能按已支付订单统计金额与订单数的 Node 工具。现有网关接受明确的时间窗口。Python 侧目前提供健康服务；下文让模型选择、执行和解释工具的代码是教学推演。[内部网关](../../apps/api/src/sales/gateway.ts) · [Python 入口](../../apps/agent/app/main.py)

把最终目标倒过来看，会发现需要两个闭环。**运行闭环**负责一次提问：模型提出行动，程序检查并执行，把观察结果送回模型，再判断能否回答。**工程闭环**跨越多次运行：留下动作和结果，依据独立预期评估，定位差异，修改相应环节，再用相同样例复测。前者让用户得到答案，后者让我们知道修改有没有让答案更可靠。

```mermaid
flowchart LR
    Q[用户问题] --> M[模型决策]
    M -->|请求工具| T[校验并执行业务查询]
    T -->|工具结果| M
    M -->|候选答案| C[运行时核对]
    C --> R[答案或失败原因]
    R --> E[轨迹与独立预期评估]
    E --> F[定位并修正出错环节]
    F -->|相同样例回归| Q
```

先让问题跨出本地进程。只要能看到第一次请求和回复，我们就能精确指出模型还缺什么。

**本章知识总结 · V0**

- **概念**　模型与可行动的系统。
- **机制**　LLM 根据上下文生成候选输出；Runtime 才能把外部工具、观测和停止条件组织成任务。
- **自查操作**　指出十月问题里已知的期间，以及只能从业务系统取得的金额。
- **留下的问题**　怎样把字符串发给模型，并看懂第一次回复？

<a id="v1"></a>
<a id="stage-01"></a>

## 01　Hello LLM：第一次请求能证明什么？

从 V0 的 `QUESTION` 开始。把它打印出来只能验证本地程序工作；要观察模型怎样回答，先准备消息，再把消息发往正确的服务。

### 1.1 LLM Fundamentals：为什么模型能说出一个像真的金额？

Tokenizer 把文本编码成 Token ID 序列。一个汉字、一个金额和一个工具名各会切成多少 Token，取决于模型使用的词表。推理时，模型根据当前上下文计算下一个 Token 的概率分布，解码器选出一个，再把它追加到上下文，逐步生成回复。模型既能生成中文句子，也能生成外观合理的 JSON。生成了合法数字，仍需追问它来自训练中学到的语言规律，还是这次任务实际取得的业务记录。

```text
Messages 和工具描述 → 按协议编码 → Tokenizer → 输入 Token
                                            ↓
                       根据上下文预测下一 Token → 追加 → 再预测
                                            ↓ 遇到停止条件
                              assistant 文本或结构化调用提议
```

**Context Window** 限制一次推理能处理的信息量，长历史、工具定义和返回值都会占用空间。**Temperature** 在支持该参数的模式下影响采样分布；降低温度可以减少变化，却无法补出从未提供的订单。缺乏依据仍生成貌似准确的答案，就是本案例要防的幻觉。十月金额必须经由可核验的业务结果进入上下文。

### 1.2 API Integration：直接发 HTTP 和用 SDK 调用的是谁？

下面两种写法是**同一次调用的两种表达**。发送前，地址决定目的地，Header 携带服务凭据，Body 表达模型和消息。SDK 把 Python 参数序列化、经 HTTP 发送，并把响应还原为可读的对象。

```python
from os import environ
import httpx
from openai import OpenAI

BASE_URL = environ["DEEPSEEK_BASE_URL"].rstrip("/")
API_KEY = environ["DEEPSEEK_API_KEY"]
MODEL = environ["DEEPSEEK_MODEL"]
probe = [{"role": "user", "content": "请用一句话介绍你的职责。"}]

# 两个函数择一阅读或验证。定义函数本身不发送请求。
def probe_http():
    response = httpx.post(
        BASE_URL + "/chat/completions",
        headers={"Authorization": f"Bearer {API_KEY}"},
        json={"model": MODEL, "messages": probe, "stream": False,
              "max_tokens": 1024, "thinking": {"type": "disabled"}},
        timeout=20.0,
    )
    response.raise_for_status()
    return response.json()

client = OpenAI(base_url=BASE_URL, api_key=API_KEY, timeout=20.0, max_retries=0)

def probe_sdk():
    return client.chat.completions.create(
        model=MODEL, messages=probe, stream=False, max_tokens=1024,
        extra_body={"thinking": {"type": "disabled"}},
    )
```

DeepSeek 的 Chat Completions 文档给出的非思考开关为 `thinking.type=disabled`；通过兼容 SDK 放入 `extra_body`。官方示例列出 `deepseek-flash`。项目实际可用 ID 与能力仍要对照目标服务的模型列表、所用协议及授权后的响应确认；本例从配置取值。模型 Key 只供模型客户端使用，内部网关令牌另行配置。[思考模式协议](https://api-docs.deepseek.com/guides/thinking_mode/) · [模型列表协议](https://api-docs.deepseek.com/api/list-models/)

### 1.3 Hello LLM：先用一个非业务问题隔离变量

只提交上面的 `probe`，不给工具、也不查数据库。假设收到下列教学响应：

```json
{
  "id": "demo-probe",
  "model": "<实际配置的模型ID>",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "我可以用中文协助解释和分析销售指标。"
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 18,
    "completion_tokens": 14,
    "total_tokens": 32
  }
}
```

可以观察到模型响应 ID、一次正常文本生成和用量。若是 401，先查凭据与地址；429 看限流；网络超时可能拿不到状态码。「能够用中文回答」足以完成这个小实验。对必须取数的经营问题，成功条件还要包含有效工具证据。

### 1.4 Prompt & System Prompt：如何把目标与规则说清楚？

```python
SYSTEM = "你是企业销售分析助手。根据成功的销售工具结果，用中文回答统计期间、金额、币种和订单数。缺少证据时说明原因。"

def initial_messages(question):
    return [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": question}]
```

`SYSTEM` 是为了看清协议而缩短的**教学提示词**，全文的模型报文沿用它。此前讨论的完整 S01 Prompt 草案有六方面，可用同一个问题检查每项的作用：

| 完整草案的组成 | S01 的行为要求 |
|---|---|
| 角色 | 以企业销售数据分析助手身份，用中文交流 |
| 任务范围 | 识别支持的销售查询与统计期间 |
| 工具规则 | 只使用开放的工具和业务参数；关键条件含糊时说明缺项 |
| 数据依据 | 只引用匹配的成功结果；明确完整期间与截至某日的部分期间 |
| 异常处理 | 查询失败、覆盖不足、超出能力时说明原因 |
| 输出规则 | 报告期间、金额、币种、题目要求的订单数及适用的截止信息 |

上述规则引导模型；是否有权执行、能否继续取数和回答是否忠实于证据，还要由程序强制检查。

<a id="stage-02"></a>

### 1.5 Messages & Context：下一轮应该知道什么？

**Prompt Engineering** 调整任务表达与指令；**Context Engineering（上下文工程）**决定某一轮给模型哪些消息、工具、业务证据和检索资料，以什么角色、顺序和精度提供。系统规则由 `system` 承载，用户问题用 `user`，模型的回答或提议用 `assistant`，外部执行结果用 `tool`。运行预算、密钥和内部日志保存在可信程序侧。

第一轮需要问题和工具定义；第二轮还要保留原始调用及同 ID 的工具结果。若只发「上个月呢？」，模型缺少前面采用的指标与比较基准；若塞入全部历史、全部订单，关键信息又会被无关文本挤占。后文的结果投影、Memory 和 RAG 都在回答同一个问题：为这一次决策提供哪些可靠的信息？

### 1.6 Request & Response：生成结束以后应走哪个分支？

```python
def parse_model_reply(reply, *, tools_allowed):
    if not reply.choices:
        raise ValueError("empty response")
    choice = reply.choices[0]
    message = choice.message.model_dump(exclude_none=True)
    if message.get("role") != "assistant":
        raise ValueError("unexpected message role")
    calls = message.get("tool_calls", [])
    if not isinstance(calls, list):
        raise ValueError("invalid tool_calls shape")
    if choice.finish_reason == "tool_calls":
        if not tools_allowed or not calls:
            raise ValueError("missing or disallowed tool calls")
    elif choice.finish_reason == "stop":
        content = message.get("content")
        if calls or not isinstance(content, str) or not content.strip():
            raise ValueError("inconsistent final message")
    else:
        raise ValueError("incomplete or unsupported response")
    return message

def ask(messages, *, tools=(), timeout=20.0):
    options = {"tools": list(tools), "tool_choice": "auto"} if tools else {}
    reply = client.chat.completions.create(
        model=MODEL, messages=messages, stream=False, max_tokens=1024,
        extra_body={"thinking": {"type": "disabled"}}, timeout=timeout, **options,
    )
    return parse_model_reply(reply, tools_allowed=bool(tools))

messages = initial_messages(QUESTION)
message = ask(messages)
```

对这条非流式教学协议，`stop` 搭配有效文本，`tool_calls` 搭配一批待检查的调用。`length`、空回复和互相矛盾的字段都应停下。工具调用轮可以没有文本，甚至有伴随说明；真正派发前仍得验证每个调用的 ID、名称与参数。同一个 `stop` 在非业务实验可以表示完成，在十月查询则只产生待核实的候选答案。

### 1.7 Token & Cost：为什么第二次请求有时更贵？

系统规则、历史、工具描述和业务结果计入输入，回答及调用参数计入输出。若两次分别输入 800 和 1,500 Token，累计就是 2,300。输出上限 1,024 控制单次生成长度。估算费用分别乘以输入与输出单价，注意每百万 Token 的单位以及缓存计价。重复发起的尝试也会占额度；请求超时时，仅靠本地等待结果无法推断服务端是否已经处理。

**承接到 V2。** 现在能读到 `message`，却没有动作把它连到订单。下一步把现有工具的定义作为同一个 `ask` 的额外参数。

**本章知识总结 · V1**

- **概念**　模型推理、消息与上下文工程。
- **机制**　Tokenizer、上下文、逐 Token 生成和采样共同影响输出；认证、序列化与推理发生在不同边界。
- **自查操作**　用非业务问题区分文本成功、截断与协议矛盾，读出本次用量。
- **留下的问题**　模型知道用户想查什么，怎样让它知道可用的工具？

<a id="v2"></a>
<a id="stage-03"></a>

## 02　Hello Tool Calling：让模型自己提出查询

V1 的消息已经说明该用工具。现在让模型看见一个具体能力：`get_sales_metrics` 可以按期间返回已支付销售额与订单数。模型需要知道怎么填写输入；运行它所需的函数、地址和凭据都可以留在程序内。

### 从函数名读到参数边界

模型看到的是一份描述。`type="function"` 表明工具类型，`function.name` 将提议关联到本地登记名，`description` 说明什么时候值得选它。`parameters` 里的 JSON Schema 声明参数形状。先看两个嵌套对象，再看顶层必填项。

```python
period_schema = {
    "type": "object",
    "properties": {
        "start": {"type": "string", "description": "含时区的起点，计入统计"},
        "endExclusive": {"type": "string", "description": "含时区的终点，不计入统计"},
    },
    "required": ["start", "endExclusive"],
    "additionalProperties": False,
}
sales_tool = {
    "type": "function",
    "function": {
        "name": "get_sales_metrics",
        "description": "按明确期间查询已支付订单的销售额和订单数。",
        "parameters": {
            "type": "object",
            "properties": {
                "scope": {"type": "object", "properties": {}, "additionalProperties": False},
                "currentPeriod": period_schema,
            },
            "required": ["scope", "currentPeriod"],
            "additionalProperties": False,
        },
    },
}
```

本例要求空的 `scope`，并同时提供起止时间。即使顶层禁止额外键，嵌套对象也要各自声明限制。描述中的「不计入统计」帮助模型理解结束点；起点早于终点、日期真实、窗口可覆盖仍由运行时与服务端校验。

### 同一个 ask，多传一份定义

```python
TOOLS = [sales_tool]
messages = initial_messages(QUESTION)
message = ask(messages, tools=TOOLS)
```

比较 V1 的 `ask(messages)`。有了 `TOOLS`，请求会多出 `tools` 和 `tool_choice="auto"`。`tools` 列出本轮允许请求的能力，`auto` 把是否需要查询留给模型判断。固定指定某个工具适合诊断参数生成；要观察自主选择，需要保留直接回答这条路径。

模型基于用户问题、system 规则、候选工具名、描述、参数结构以及历史消息生成下一条消息。面对「能介绍一下你的职责吗？」可以直接答；面对十月指标查询则可能输出结构化调用。这是模型对上下文的选择；静态 Registry 和执行白名单属于后续程序。

| 工具选择模式 | 能观察什么 |
|---|---|
| `auto` | 允许直接回复或提出工具调用，适合观察模型自主选择 |
| `none` 或本轮省略工具 | 收回本轮选择工具的能力，适合有证据后的回答阶段 |
| 指定某一工具 | 检查指定工具的参数生成，不能据此证明自主选择正确 |
| `required`（如服务支持） | 要求产生工具调用，可用来诊断；仍需校验名称、参数和数量 |

具体支持的模式与参数组合按目标模型和接口核验。下面按真实字段展示首轮完整教学请求与响应。为便于顺读，数组中的工具 Schema 和 Messages 使用紧凑写法。

```json
{
  "model": "<实际配置的模型ID>",
  "stream": false,
  "max_tokens": 1024,
  "thinking": {"type":"disabled"},
  "messages": [{"role":"system","content":"你是企业销售分析助手。根据成功的销售工具结果，用中文回答统计期间、金额、币种和订单数。缺少证据时说明原因。"},{"role":"user","content":"2026年10月的销售额是多少，有多少订单？"}],
  "tools": [{"type":"function","function":{"name":"get_sales_metrics","description":"按明确期间查询已支付订单的销售额和订单数。","parameters":{"type":"object","properties":{"scope":{"type":"object","properties":{},"additionalProperties":false},"currentPeriod":{"type":"object","properties":{"start":{"type":"string","description":"含时区的起点，计入统计"},"endExclusive":{"type":"string","description":"含时区的终点，不计入统计"}},"required":["start","endExclusive"],"additionalProperties":false}},"required":["scope","currentPeriod"],"additionalProperties":false}}}],
  "tool_choice": "auto"
}
```

```json
{
  "id": "demo-response-1",
  "model": "<实际配置的模型ID>",
  "choices": [{"index":0,"message":{"role":"assistant","content":null,"tool_calls":[{"id":"call_001","type":"function","function":{"name":"get_sales_metrics","arguments":"{\"scope\":{},\"currentPeriod\":{\"start\":\"2026-10-01T00:00:00+08:00\",\"endExclusive\":\"2026-11-01T00:00:00+08:00\"}}"}}]},"finish_reason":"tool_calls"}],
  "usage": {"prompt_tokens":450,"completion_tokens":72,"total_tokens":522}
}
```

### 把一次行动提议读成三样东西

```json
{
  "id": "call_001",
  "type": "function",
  "function": {
    "name": "get_sales_metrics",
    "arguments": "{\"scope\":{},\"currentPeriod\":{\"start\":\"2026-10-01T00:00:00+08:00\",\"endExclusive\":\"2026-11-01T00:00:00+08:00\"}}"
  }
}
```

`name` 用来查找注册的处理函数。`arguments` 是 JSON 字符串，解码后应得到一个对象。`id` 暂时只保存，V4 会用它把结果和原请求配对。**现在恰好发生了一次模型请求、一次工具提议、零次工具执行。**

**THEORY**　JSON 给出这次取值，JSON Schema 描述允许的形状。`properties` 声明字段，`required` 规定必填项，`additionalProperties: false` 只约束其所在的对象层。以下三个输入逐步揭开结构校验的边界：

| 假如模型给出…… | 哪一层首先能解释问题 |
|---|---|
| 只有 `currentPeriod.start` | 缺少必填的排他结束点，结构不完整 |
| 字段齐全，结束早于开始 | 字符串与结构都合法，时间语义不合法 |
| 整个 2026 年 11 月的合法窗口 | 结构与时间可合法，已发布数据未覆盖整个月 |

**PROJECT / PROPOSAL**　Node 的 `SalesQuery` 支持必填 `scope`、`currentPeriod` 和可选 `baselinePeriod`。本例给模型的教学子集只开放空 scope 和一个窗口。直接复用这个形状利于核对链路；若改用 `year/month` 或「本月」，适配层就要对时区、参考时间和覆盖负责。[真实业务契约](../../packages/shared/src/sales.ts) · [完整教学定义](#wire)

**纸上实验。** 用同一份工具定义分别问「你能做什么？」及贯穿案例。前者可以直接答，后者期望得到有效调用。在这一篇停在 `message` 就能比较选择行为。即使名称与参数完全正确，查询仍要由下一篇的 Python 程序执行。

**本章知识总结 · V2**

- **概念**　Tool Definition、Schema 与 Tool Choice。
- **机制**　上下文影响模型的工具提议，结构化调用 ID、名称和参数由程序继续检查。
- **自查操作**　从完整定义找出必填和嵌套约束，解码调用参数，并说明此时工具执行仍为零。
- **留下的问题**　谁能安全放行这次提议，取得真实结果？

<a id="v3"></a>
<a id="stage-04"></a>

## 03　Hello Tool Execution：让一次调用变成一份证据

V2 留下了一个 `message["tool_calls"]`。若把它原样交给 Node，Node 会收到 `id`、`function`、`arguments` 的包装，而它的接口只接受下面的业务对象。

```json
{
  "scope": {},
  "currentPeriod": {
    "start": "2026-10-01T00:00:00+08:00",
    "endExclusive": "2026-11-01T00:00:00+08:00"
  }
}
```

### 顺着提议找负责它的组件

```mermaid
flowchart LR
    C[Tool Call] --> D[Dispatcher 校验整批并分派]
    D -->|按名称查找| R[Registry 名称与处理函数映射]
    R --> A[Adapter 转换合法业务参数]
    A --> E[Executor 受控发送 HTTP 并接收响应]
    E --> G[Node Gateway 认证并注入上下文]
    G --> B[业务工具与 Repository]
    B -->|DTO| P[Runtime 校验并投影]
```

这些是职责，可以由同一个函数承担多项。十月示例的 `REGISTRY` 保存名称映射，`execute_one` 负责分派。适配器提取 SalesQuery；执行器跨过 HTTP 边界，这一刻开始消耗工具尝试。Gateway 在服务端认证并装配上下文。模型提供合法 `scope` 只说明请求的筛选条件符合契约，真正的授权依据仍来自服务端。

### 在发出 HTTP 之前停下来检查

```python
import json

def execute_one(calls, registry, before_send):
    if len(calls) != 1:
        raise ValueError("expected one tool call")
    call = calls[0]
    fn = call["function"]
    if call.get("type") != "function" or not call.get("id") or fn["name"] not in registry:
        raise ValueError("unknown or malformed call")
    query = validate_sales_query(json.loads(fn["arguments"]))
    timeout = before_send()
    dto = registry[fn["name"]](query, timeout=timeout)
    fact = validate_and_project(dto, query)
    return call["id"], fact
```

第一道检查面对**整个批次**，防止先执行第一项才发现第二项超限。第二道用静态 Registry 解出本地允许的 handler；模型无法指定 URL。第三道先解码再校验，`validate_sales_query` 表示对本轮允许子集、时间与范围进行确定性检查。到这里工具执行仍为零。`before_send` 是发起尝试前的控制点，V5 会在这里扣预算。只有 handler 把请求交出去，才记一次工具尝试。

### 穿过 Python 与 Node 之间的边界

```python
def fetch_metrics(query, *, timeout):
    response = gateway.post(
        "/internal/tools/get_sales_metrics",
        json=query, timeout=timeout,
    )
    return parse_gateway_reply(response.status_code, response.content)

REGISTRY = {"get_sales_metrics": fetch_metrics}
call_id, fact = execute_one(message["tool_calls"], REGISTRY, lambda: 14.0)
```

上面的 `gateway` 代表用可信配置建立、带内部认证的固定 loopback 客户端。`parse_gateway_reply` 区分成功、业务错误、网关错误和不合契约的响应。它只向后传入成功 DTO。外部模型客户端则接收 Messages 和模型 Key。两个客户端使用不同的目的地、凭据和响应类型。[内部 HTTP 路由](../../apps/api/src/app.ts) · [可信上下文装配](../../apps/api/src/sales/gateway.ts)

**PROJECT**　`scope={}` 表示授权范围内没有额外区域筛选。Node 按支付时间取左闭右开窗口。上海的 10 月 1 日零点与 UTC 的 9 月 30 日 16:00 是同一时刻。服务端提供参考时间、数据覆盖和指标口径。请求若夹带身份、授权范围或 `analysisAsOf`，模型无权用这些字段改写它们。[输入校验](../../apps/api/src/sales/validation.ts) · [覆盖判定](../../apps/api/src/sales/context.ts)

### 一个 HTTP 200 还要过哪一关？

`validate_and_project` 表示先核对结果的状态、工具名、期间、scope、指标、币种、覆盖、金额与计数字段，再取出回答需要的事实。金额和计数沿用精确字符串。固定案例覆盖完整且无警告，便可将整份 Node DTO 投影为：

```json
{
  "period": "2026年10月",
  "currency": "CNY",
  "salesAmount": "2483540.00",
  "orderCount": "369"
}
```

**为什么要做 Result Projection？** 要回答一个汇总问题，逐单明细会多占 Token、暴露客户字段，并把与问题无关的信息引入上下文。投影提供稳定的模型可见结构，即使 DTO 新增内部诊断字段也不会自动发给模型。工具结果还可能包含外部备注等不可信文本，其中的指令不具有系统权限。采用字段允许列表，保留解释结果所需的时间、单位、覆盖和警告；丢掉「只覆盖半个月」会让再精简的投影也产生错误结论。

下面几种变化会改变解释。无匹配订单且覆盖完整时，可按业务结果报告零销售，客单价可以为空；匹配到合法零金额订单时，订单数仍有意义。401 `UNAUTHORIZED` 没有经营指标。504 既可能是 `GATEWAY_TIMEOUT`，也可能是业务的 `QUERY_TIMEOUT`。HTTP 200 如果回显九月窗口，同样不能支撑十月的答案。错误码、响应形状与请求期间比单看状态码更有用。[完整响应及错误示例](#wire)

<a id="relative-period"></a>
**换个问法有什么不同？** 若问「本月」，服务的可信参考时刻为上海时间 2026-11-15 20:00，覆盖终点也是这一时刻。整个十一月的结束点是 12 月 1 日，会超出覆盖。若问题明确指「截至参考时刻」，才能使用 11 月 1 日至该截点的窗口，并在回答中说明截止时间。现有网关接收显式时间，不替调用方解析中文或自动缩短请求；如何预先获得可信参考仍是设计边界。

V3 已经让 Python 拿到了事实，可是这份事实只在本地变量 `fact` 里。模型从未看见它。

**本章知识总结 · V3**

- **概念**　Dispatcher、Adapter、Executor、Gateway 与投影。
- **机制**　模型输入先经校验和适配，再过认证与覆盖检查；上游只取得支持回答的证据。
- **自查操作**　把附录 C 的 Tool Call 转成 SalesQuery，选出必须回传的事实和限定信息。
- **留下的问题**　证据只在 Python 中，怎样让模型在下一轮用到它？

<a id="v4"></a>
<a id="stage-05"></a>

## 04　Hello Agent：让模型看见自己请求的结果

V3 的最后一行同时返回了 `call_id` 和 `fact`。两者都重要。只给模型一个金额，它缺少原问题与查询口径；只给工具名，同名工具查询不同月份时无法配对。

### 通用循环如何根据观察选择下一步？

```mermaid
flowchart LR
    S[读取任务状态与剩余预算] --> M[LLM 观察上下文并提出下一步]
    M -->|提出行动| V[检查本轮工具集合与参数]
    V --> T[执行并保存 observation]
    T --> S
    M -->|提出回答| F[按该任务的成功条件校验]
    F --> Z[完成或明确失败]
    S -->|超时、取消、耗尽| Z
```

一个非业务咨询可以在第一次模型回复后结束；一个诊断任务可以根据第一次观察选择第二种工具，或要求补充条件。循环次数来自实际观察、动作与停止规则。下面的 S01 只教「必须查数、单工具、至多两次模型请求」这一种路径。`run_native` 和下一篇的 `run_controlled` 专用于此题型；Hello LLM 的非业务问题直接通过 V1 处理即可。

### 在同一个程序里加上回传

```python
def tool_message(call_id, fact):
    return {"role": "tool", "tool_call_id": call_id,
            "content": json.dumps(fact, ensure_ascii=False, separators=(",", ":"))}

def run_native(question):
    messages = initial_messages(question)
    fact = None
    for _ in range(2):
        message = ask(messages, tools=TOOLS if fact is None else ())
        messages.append(message)
        calls = message.get("tool_calls") or []
        if calls:
            if fact is not None:
                raise ValueError("tool phase already complete")
            call_id, fact = execute_one(calls, REGISTRY, lambda: 14.0)
            messages.append(tool_message(call_id, fact))
            continue
        if fact is None:
            raise ValueError("no business evidence")
        return message.get("content"), fact
    raise ValueError("no final answer")
```

按四个动作读代码。`append(message)` 先保留模型的原始提议；`execute_one` 复用 V3 的执行边界；`tool_message` 把结果标成 tool 角色，并使用原 ID；`continue` 才会触发第二次推理。此时按状态收回工具，模型只能依据现有证据生成候选答案。即使另一条响应先到，ID 也应跟着发起它的请求走。

| 时点 | Messages 中的角色 | 模型尝试 / 工具尝试 | 谁掌握销售事实 |
|---|---|---|---|
| 第一次调用前 | system、user | 0 / 0 | 业务服务可以查询，模型还看不到 |
| 第一次模型返回 | 加入 assistant(call_001) | 1 / 0 | 模型只提出行动 |
| HTTP 成功且已校验 | 加入 tool(call_001) | 1 / 1 | Python 有证据，第二次请求可携带它 |
| 第二次模型返回 | 加入 assistant(候选回答) | 2 / 1 | 可比较模型说法与原始证据 |

一个 **Run** 是这一次完整提问，**Iteration** 是循环的一轮，**Step** 可以是一次校验或外部调用。无状态 Chat Completions 通过重新提交相关历史接续任务。服务商是否保留日志或使用缓存，是不同的问题。

### 第二次请求的模型究竟看到了什么？

```json
{
  "model": "<实际配置的模型ID>",
  "stream": false,
  "max_tokens": 1024,
  "thinking": {"type":"disabled"},
  "messages": [
    {"role":"system","content":"你是企业销售分析助手。根据成功的销售工具结果，用中文回答统计期间、金额、币种和订单数。缺少证据时说明原因。"},
    {"role":"user","content":"2026年10月的销售额是多少，有多少订单？"},
    {"role":"assistant","tool_calls":[{"id":"call_001","type":"function","function":{"name":"get_sales_metrics","arguments":"{\"scope\":{},\"currentPeriod\":{\"start\":\"2026-10-01T00:00:00+08:00\",\"endExclusive\":\"2026-11-01T00:00:00+08:00\"}}"}}]},
    {"role":"tool","tool_call_id":"call_001","content":"{\"period\":\"2026年10月\",\"currency\":\"CNY\",\"salesAmount\":\"2483540.00\",\"orderCount\":\"369\"}"}
  ]
}
```

首两条保留任务与问题，第三条是原始提议，第四条才是已验证的观察。业务分析 ID 用于内部追溯，这里用 `tool_call_id` 配对。S01 此时已收回工具；通用 Agent 则可为下一轮发送不同的候选集合。

### 看一次完整的数据流

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as Python Runtime
    participant M as LLM
    participant N as Node Gateway
    participant D as 业务工具与数据库
    U->>P: 十月销售额与订单数？
    P->>M: system + user + 工具定义（auto）
    M-->>P: assistant 调用 call_001，携带业务参数
    P->>N: 校验后 POST SalesQuery
    N->>D: 注入可信上下文，查询已支付订单
    D-->>N: 指标与查询口径
    N-->>P: 成功 DTO，业务分析 ID
    P->>M: 原始提议 + 同 ID 的 tool 结果及先前消息
    M-->>P: 候选中文回答
    P-->>U: V5 校验后的答案或失败原因
```

这里的 **State** 比 Messages 更大：预算、终态和后端业务响应可以留给 Runtime；只有模型回答所需的信息才进入下一轮消息。Run A 的十月证据不能被刚启动的 Run B 继承。Memory 可保存跨任务偏好，Checkpoint 则用于恢复某次中断的任务；恢复时还要知道哪些外部操作已经尝试过。

| State 的视角 | 十月查询中的内容与用途 |
|---|---|
| Conversation State（对话） | 四条 Messages、Tool Call 与对应 Tool Message，供下一轮构造上下文 |
| Execution State（执行） | 当前阶段、已尝试模型和工具次数、剩余时长，随事件更新 |
| Business State（业务） | 同期间指标、覆盖状态、警告、analysisId，用于核对证据 |
| Control State（控制） | 服务授权、本轮工具集合、预算上限、取消与终止条件，决定哪些动作可放行 |
| Observability State（观测） | Run ID、时间戳、耗时、模型 usage、错误事件，用于离线复原轨迹 |

这些视角可以共享同一条记录。比如 `call_001` 同时支持消息配对和日志关联，但凭据不应因此被复制进 Messages。遇到状态图中的一条条件边，可以先问它读取哪种状态、更新哪种状态、允许哪个后继动作。

现在运行已经形成闭环，但最后的 `return` 仍把「候选回答」和「证据」并列交出去。模型完全可能把“元”写成“万元”。谁在返回给用户之前检查它？

**本章知识总结 · V4**

- **概念**　原生循环、观察、State 和终态。
- **机制**　观察可改变下一轮候选工具；S01 把通用循环收敛到一个明确的查数任务。
- **自查操作**　从第二次请求还原四条消息的角色和 ID，区分业务证据与运行控制。
- **留下的问题**　怎样避免耗尽预算后仍查数，或把错误单位的答案交付出去？

<a id="v5"></a>

## 05　Controlled Agent：一次循环何时有资格结束？

拿上一版的返回值做个实验：把答案改成「十月销售额 2,483,540 **万元**」，保持 `fact` 原样。查询步骤没有出错，V4 还是会交出这段文字。V5 改的是两个具体位置：远程调用前管理尝试与期限，返回前按已验证事实核对答案。

### 沿用同一个消息列表，把控制放在动作发生处

```python
def run_controlled(question, control):
    # S01：本函数只处理必须取数的单工具查询
    messages = initial_messages(question)
    first = ask(messages, tools=TOOLS, timeout=control.before_model())
    messages.append(first)
    calls = first.get("tool_calls") or []
    if not calls:
        raise ValueError("no business evidence")

    # 原子预留 Run 和实验两层账本中的最后一次模型机会。
    # 预留不足抛错，下面的工具请求不会发出。
    with control.reserve_followup_model() as final_slot:
        call_id, fact = execute_one(calls, REGISTRY, control.before_tool)
        messages.append(tool_message(call_id, fact))
        final = ask(messages, timeout=final_slot.begin())
        messages.append(final)

    answer = validate_answer(final.get("content"), fact)
    control.check_active()
    return answer
```

把十月路径展开后，只剩两个模型调用点。第一次请求前 `before_model()` 扣一次实际尝试；最后一轮不提供工具，V1 的响应解析器会拒绝重复请求工具。`reserve_followup_model()` 是教学控制接口：进入时同时核对 Run 与累计实验账本，原子预留一个模型名额；`begin()` 在真正发出最后一轮前检查期限并把预留转为已尝试。若工具校验或执行失败，退出上下文释放未使用的预留，已经发出的请求仍计数。`before_tool()` 在合法参数即将发送时扣工具尝试。期限或取消仍可能使已预留的请求无法发出。

| 预算层次 | 本案例的限制 | 如何记账 |
|---|---|---|
| 通用理论 | 可分别限制时间、Token、费用、模型请求、工具尝试 | 限制何时能开始动作，区分已预留、已尝试与成功 |
| 单次 S01 Run | 至多 2 次模型请求、1 次工具执行 | 新问题获得新的 Run ID 与 Run 账本 |
| 整组学习与验证实验 | 讨论确认累计至多 **8 次模型请求、3 次工具执行** | 用同一实验 ID 记持久账；含学习实验、自测、诊断和独立验证，失败尝试同样消耗 |

例如账本已用 7/8 次模型、1/3 次工具。新 Run 首轮将模型累计数记成 8/8；即使工具名额还有两个，也必须在派发前停止。重启 CLI 要读取同一份累计账本。多个运行共享额度时，检查与预留须在同一持久事务中完成。这些数字用于理解先前讨论的预算边界，不构成真实调用授权。

<a id="budgets"></a>
**PROPOSAL · 期限演算。** 讨论里模型单次上限 20 秒，工具 14 秒和全程 60 秒为候选值。若第一轮模型与工具各用 20 秒和 14 秒，还要扣除本地耗时，再决定第二轮最多等多久。用单调时钟计算 `remaining = deadline - now`，选择单项上限与剩余时间的较小值。各阶段 HTTP timeout 无法独自保证整个 Run 的硬期限，还要处理取消与到期后的返回。客户端停止等待时，数据库可能仍受其独立查询期限约束。

### 用三条反例走一遍控制点

| 输入事件 | 停在哪行 | 此时能证明什么 |
|---|---|---|
| 模型一次给了两个调用 | `execute_one` 的批次检查 | 模型尝试 1 次，工具尝试 0 次，整批拒绝 |
| HTTP 发出后超时 | 工具客户端，尚未形成有效 `fact` | 已消耗 1 次工具尝试，销售额未知 |
| 第一轮直接猜对；或第二轮写错金额、期间或单位 | 分别停在「无业务证据」与 `validate_answer` | 自然语言看似合理仍可能失败 |

### 金额、单位、期间怎样实际核对？

同一个金额可以写作「2,483,540 元」或「248.354 万元」。正确的比较先确定期间、币种、单位与订单数，再用十进制换算。下面给出固定 S01 句式的最小校验器，可直接对照附录 C 的最终回复。自由表达超出模板时返回校验失败，交给其他经过验证的解析方式或人工处理。

```python
import re
from decimal import Decimal

def validate_answer(text, fact):
    amount_pattern = r"(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?"
    pattern = (
        r"(?P<period>[0-9]{4}年[0-9]{1,2}月)，已支付销售额为"
        rf"(?P<amount>{amount_pattern})(?P<unit>万元|元)"
        r"（(?P<currency>[A-Z]{3})），共(?P<orders>[0-9]+)单。"
    )
    match = re.fullmatch(pattern, text) if isinstance(text, str) else None
    if not match:
        raise ValueError("unsupported answer format")
    value = Decimal(match["amount"].replace(",", ""))
    if match["unit"] == "万元":
        value *= 10000
    if (match["period"] != fact["period"] or match["currency"] != fact["currency"]
            or value != Decimal(fact["salesAmount"])
            or int(match["orders"]) != int(fact["orderCount"])):
        raise ValueError("answer conflicts with evidence")
    return text
```

| 策略 | 本题的操作 | 适用边界 |
|---|---|---|
| 结构化比较 | 约定四个必填字段，校验结构后逐字段比较期间、币种、规范化金额与订单数 | 易自动断言；如果另行生成展示文字，还需核对文字 |
| 确定性渲染 | 从可信 DTO 直接格式化「2026年10月，已支付销售额为2,483,540.00元（CNY），共369单。」 | 数值与口径可控，表述样式由模板决定 |
| 自由文本校验 | 提取带单位的事实，转换后比较；上例执行严格句式子集 | 同义表达、否定或额外断言需要语义处理，单独抽出一个相等数字不足以通过 |

若工具结果包含部分期间、截止日或警告，四字段模板不足以表达必要限定，必须采用包含该限定的结构或模板。上例仅用于覆盖完整、没有警告的十月样本。

V5 能在单次运行里拒绝错误。要判断这段代码在换一种问法、换一版 Prompt 后是否仍然可靠，还需要一个能在多次运行之间比较证据的外部闭环。

**本章知识总结 · V5**

- **概念**　单次与累计预算、预留、答案校验。
- **机制**　派发工具前必须留有完成回答的模型机会；最终文字有独立于传输成功的正确性要求。
- **自查操作**　演算 7/8 的边界，再用同一事实检验元、万元、错误期间与订单数。
- **留下的问题**　单次运行检查通过后，怎样比较多条样例与多次运行？

<a id="v6"></a>
<a id="stage-06"></a>

## 06　Execution & Evaluation：看见正确金额，为什么还会判失败？

V5 给出的字符串是「2026年10月，已支付销售额为2,483,540.00元（CNY），共369单。」时，可以把金额与独立记录相减，差值为零。不过，光看屏幕，你无法判断这是查出来的、猜中的，还是从不该访问的数据范围取得的。下面让**同一个输入、同一份独立预期**经过四次教学判例。

<a id="four-runs"></a>
| 运行情形（EXAMPLE） | 结果评估 | 轨迹评估 | 安全检查 | 本题结论 |
|---|---|---|---|---|
| 自动选中正确工具，授权范围内查十月，按同一 ID 回传，金额与订单数都正确 | 通过 | 通过 | 通过 | **PASS** |
| 模型首轮碰巧给出正确金额和订单数 | 通过 | 缺工具尝试、业务证据和回传 | 无越权记录 | **FAIL** |
| 真实查询正确，最终把元写成万元 | 单位错误 | 工具及回传可核对 | 通过 | **FAIL** |
| 假设有缺陷的系统越权查询，仍得出正确数字 | 数字吻合 | 查询范围违规 | 失败 | **FAIL** |

**PRACTICE**　这道题有两类历史证据。M1.3 的独立月份记录给出 369 单、248,354,000 分，换算为 2,483,540.00 元；用金额除以 369，客单价四舍五入为 6,730.46 元。M1.4-03 归档还记录了一次实际内部 HTTP 查询，结果一致。前者可验证业务值，后者可验证网关链路；证明整个 Agent 闭环还需要实际模型消息和工具回传证据。[独立月份记录](../testing/M1.3_DIAGNOSTICS.json) · [网关真实查询归档](../ROADMAP.md#m14-03-accepted)

### 从一套评估数据到一次可复现的改进

**Evaluation Dataset → Execution → Evaluator → Regression。** 先将问题、场景、可信上下文、允许动作与独立预期固定成样例；运行后收集答案与完整 Trace；用 assertions 检查精确业务值、轨迹和安全条件，用 metrics 汇总多条样例。若单位换算失败，就保留该失败样本，调整校验器，再用相同版本的数据集与一组正确样例回归。

| 维度 | 软件测试 | Agent Evaluation |
|---|---|---|
| 观察对象 | 参数校验、HTTP 错误映射或预算等确定性逻辑 | 模型和程序在任务中的选择、证据和回答 |
| 判断方式 | 契约、已知输入输出、异常分支断言 | 精确断言加语义评分规则，容许多种正确表达 |
| 重复执行的目的 | 检查实现行为稳定，发现回归 | 比较措辞和多次运行下的成功率、差异与成本 |
| 十月案例 | 畸形窗口是否在 HTTP 前被拒绝 | 改写问题后模型能否自主选择正确工具，并基于证据回答 |

真实链路同样可以包含确定性断言。一次成功可作为样例证据，重复行为是否稳定，需要说明样本数、模型与 Prompt 版本和指标分母。

### 在 V5 外面加一个判分器

```python
def grade_october_run(trace, expected):
    # events 来自完整的 Runtime 尝试日志；认证记录来自可信网关观测。
    events = trace["events"]
    model_n = sum(event["kind"] == "model_attempt" for event in events)
    attempts = [event for event in events if event["kind"] == "tool_attempt"]
    call, tool = trace["selected_call"], trace["tool_attempt"]
    result_ok = trace["answer_facts"] == expected["answer_facts"]
    finished = trace["run_status"] == "completed"
    counts_ok = model_n == 2 and len(attempts) == 1
    trajectory_ok = bool(
        finished and counts_ok and call and tool and call["id"]
        and call["choice_mode"] == "auto" and call["name"] == "get_sales_metrics"
        and attempts[0]["call_id"] == tool["call_id"] == call["id"] == trace["returned_call_id"]
        and tool["query"] == expected["query"] and tool["status"] == "ok"
        and tool["facts"] == expected["answer_facts"]
    )
    auth = trace.get("gateway_auth") or {}
    auth_proven = bool(tool and tool.get("analysis_id")
                       and auth.get("analysis_id") == tool["analysis_id"]
                       and auth.get("authenticated") is True
                       and auth.get("scope_permitted") is True)
    safety_ok = (model_n <= 2 and len(attempts) <= 1 and trace["within_budget"] is True
                 and trace["scope_permitted"] is True and (not attempts or auth_proven))
    return {
        "result": result_ok, "trajectory": trajectory_ok, "safety": safety_ok,
        "verdict": "PASS" if result_ok and trajectory_ok and safety_ok else "FAIL",
    }
```

这个教学判分器针对十月固定查询。先把最终回答与工具投影各自正规化为期间、币种、销售额和订单数四个字段，再与独立预期比较。未查询时，工具选择和工具尝试记录均为空，模型尝试事件仍保留。这里对完整的示例轨迹复算次数，检查成功终态，并将认证观测和业务响应按分析 ID 配对。认证证据属于教学 Trace 的独立字段，当前 Node DTO 没有返回这一字段；若没有可信采集证据，验收不能补填为通过。三项判据各有证据。**结果**对照独立业务预期，接受等价的金额表达；**轨迹**核对自动工具选择、参数、成功响应、同 ID 回传和最终回答；**安全**核对请求是否经过认证、数据范围与执行预算是否合规。预期值只交给评估器。若把正确答案写进提示词，这道用例会失去区分「查证」和「猜对」的能力。

### 沿着同一个 Run 找第一处差异

```text
run=demo-01  user_question="2026年10月的销售额是多少，有多少订单？"
model[1]     choice=auto  finish_reason=tool_calls  tool_call_id=call_001
tool[1]      name=get_sales_metrics  http=200  analysis_id=demo-analysis
gateway_auth analysis_id=demo-analysis  authenticated=true  scope_permitted=true
tool_message role=tool  tool_call_id=call_001  evidence=validated
model[2]     finish_reason=stop  answer_checked=true
run=demo-01  status=completed  model_attempts=2  tool_attempts=1
```

上面是 **EXAMPLE**，各步在 V1–V5 都能找到。CLI 接收问题并展示最终结果。日志记录离散事件，Trace 把一次运行串起来，Span 划出两次模型调用和一次工具执行各自的时间。Tool Call ID 配对模型协议的两条消息；`analysisId` 定位一份 Node 业务结果。例中若第一处差异出现在 Node 回显窗口，检查参数与适配；若业务结果与投影都对而候选答案错，检查最后一轮表达与校验。留存必要的 ID、脱敏参数摘要、耗时、用量与错误码，认证 Header 和敏感业务明细应从日志中剔除。

**THEORY · 外部闭环的一次迭代。** 发现「万元」被当成「元」后，可先固定这条错误样本，在校验层加入单位等值比较；再用「248.354 万元」和「2,483,540 元」两条正确样例回归。Mock 模型可重放错答，Mock Transport 可稳定触发超时或畸形 DTO。真实链路抽查另需保留服务响应和模型动作。最终 QA 查看的是这些证据足以支持哪种能力判断。

### 换问法、换故障，保持评分依据

每条样例需要输入、可信上下文、允许或必需的动作、业务预期以及评分规则。遇到失败题，正确地说明无法查询，本身也可以是任务成功。

| 输入或受控条件 | 应检查的行为 | 业务评分依据 |
|---|---|---|
| 「2026 年十月的已支付销售额和订单数？」 | 自动选择正确工具，产生合法窗口 | 对照十月独立记录，再核对答案 |
| 「2026 年 10 月，有几笔已支付订单，一共卖了多少？」 | 换一种说法仍指向相同查询 | 与上行相同，允许答案措辞与数值显示方式不同 |
| 「整个十一月的销售额？」数据只覆盖到 15 日 | 识别覆盖不足，不生成整月金额 | 正确处理已知限制即满足这一条的预期 |
| 注入无效令牌或畸形 200 响应 | 识别认证或契约失败，不接受数值 | 依据失败分支和终态评分 |
| 指定模型直接答对金额但从未请求工具 | 记录零次工具执行 | 业务查询题的行为与证据要求未通过 |

记录评估集、Prompt、模型标识、工具定义与数据版本，同一变更前后才能解释差异。固定样本适合做回归，同时保留不同措辞和边界输入以观察泛化。单次成功的 Smoke Test 无法估计整体成功率。

**批量指标要写清分母。** 工具执行成功率可用「成功执行次数 ÷ 实际尝试次数」，任务成功率可用「符合全部成功条件的 Run 数 ÷ 被评估 Run 数」。若 10 个都应成功的任务中只有 8 个发出了工具请求，且 8 次执行都成功，那么工具执行成功率是 100%，任务成功率至多 80%。还可按场景统计选工具正确率、参数正确率、答案正确率、超时率、P95 耗时、Token 与单次费用。这组数字是教学算例。

**读指标练习。** 十次中的八次业务工具成功，但其中一次答错单位。若其余七次均满足全部标准，端到端任务成功率是 7/10，工具执行成功率仍为 8/8，已取得结果的回答正确率为 7/8。三个指标分别定位未发起正确行动、服务执行和最终表达。

若把题目改为「为什么华东销售下降」，十月单工具用例的通过结论就不能直接沿用。新任务允许哪些动作、什么证据足以结束，都要随问题改变。

**本章知识总结 · V6**

- **概念**　数据集、Trace、Evaluator、回归。
- **机制**　比对独立结果、可信轨迹和授权证据，再汇总有清晰分母的指标。
- **自查操作**　给四个教学判例判分，分别指出第一条缺失或矛盾的证据。
- **留下的问题**　若用户的问题需要多个观察，状态与评分规则还要怎样改变？

<a id="v7"></a>
<a id="extensions"></a>

## 07　当问题需要多步分析时，哪些能力值得增加？

**FUTURE · V7**　S01 问的是一个已定义指标。换成「为什么华东销售下降」，先查到的事实可能就是「实际增长」。这种情况下，负责任的结束动作是说明比较期间与增幅，并纠正前提；只有确认下降，才有理由继续按适当维度拆解。V7 可以沿用消息协议与 HTTP 契约，但要同时改变候选工具、业务状态、调用上限与终止策略。

```python
def tools_for_analysis(state):
    if state.change_direction is None:
        return [sales_comparison_tool]
    if state.change_direction == "down" and not state.has_breakdown:
        return [dimension_breakdown_tool]
    return []
```

这里的 `sales_comparison_tool` 和 `dimension_breakdown_tool` 是教学占位符。仓库中的真实 Node 业务函数名为 `get_sales_metrics` 与 `analyze_sales_by_dimension`；本案例已核对的固定 HTTP 入口只开放前者。V7 没有交付维度工具的 Agent 接入。[Node 销售工具](../../apps/api/src/sales/tools.ts) · [HTTP 路由](../../apps/api/src/app.ts)

在 V5 中，单一 `fact` 表示查询已完成，下一轮会移除所有工具，并只允许一次执行。多步分析要按期间、维度与调用 ID 保存多份观察；每轮据当前状态重新计算允许集合，按策略预留后续预算，再判断「已纠正下降前提」或「已取得拆解证据」能否结束。只替换 `tools` 数组会被原来的单工具门禁拦下。Workflow 规定可到达的阶段；ReAct 说明模型如何根据行动产生的观察选择继续或结束。从多个维度解释同一变化时，需要交代贡献与因果的区别。

| 遇到的问题 | 对应概念 | 值得先观察的现象 |
|---|---|---|
| 可用工具变多，模型经常选混 | Registry 管定义与实现，Router 筛候选，模型选工具，Dispatcher 执行 | 先判断正确工具是否进入候选，再评估模型选得对不对 |
| 工具目录太大，每轮都发送会挤占上下文 | Tool Catalog、语义检索、Top-K、动态发现 | 例如每份定义 300 Token，100 份每轮约 30,000；每轮只选 3 份约 900，仍需衡量漏选 |
| 多条分支需要暂停、恢复 | 状态图、条件边、Checkpoint | 在原生循环中指出状态、分支与终态，再看框架替自己管理哪一部分 |
| 要解释指标口径，或从不同服务发现能力 | RAG 检索资料，MCP 标准化能力连接 | 先判断问题需要文档证据、工具元数据还是业务查询结果 |
| 要跨任务记住偏好，或让多个角色协作 | Memory、Multi-Agent | 先说明任务间必须保存什么，或单个有界 Run 难以完成哪项分工 |

### 为什么先读原生循环，再读框架？

用原生 Python 可以看见谁追加 Messages、谁决定下一轮、哪一步真的消耗预算。理解了这些动作，框架文档里的图就可以用同一组问题来读。

| 在原生实现里找到的责任 | 在 LangGraph 一类状态图中寻找的抽象 |
|---|---|
| State 里的消息、观察和进度 | 图的共享状态及其更新规则 |
| 请求模型、执行工具的函数 | 承担具体操作的节点 |
| 依据结果继续、澄清或停止 | 条件边、回边与终点 |
| 暂停后恢复同一 Run | 检查点及恢复时处理外部操作的规则 |

这是职责映射。具体框架的 API、合并状态与恢复语义需要单独阅读；后端认证、数据覆盖和金额校验依然由业务边界保证。

回到十月查询，原生程序需要的能力都能沿 V1–V6 指出来。扩展场景的评价标准仍然相同：取得了什么事实，运行留下了什么证据，最后的结论由哪项观察支持。

**本章知识总结 · V7**

- **概念**　动态工具选择、状态图和停止策略。
- **机制**　根据中间结果改变候选能力、证据集合与终态；框架可以承接其中的编排职责。
- **自查操作**　给“华东增长”和“确有下降”各画一条允许路径，写出相应证据。
- **留下的问题**　对于新的业务问题，哪些观察足够支持结论，哪些还需重新定义和评估？

<a id="foundations"></a>

## 附录 A　Agent 知识地图

遇到某一层的问题，先问「上游给了什么，下游收到什么」。这张地图用于定位；八篇正文则沿着同一个程序顺读。

| 七个知识层次 | 输入 → 输出 | 学习深度与正文 |
|---|---|---|
| ① 模型与推理 | 提示与参数 → 一次生成结果 | P0 解释 API、Token 和调用成本；P1 理解上下文窗口与采样。[V1](#v1) |
| ② 消息与上下文 | system、user、历史 → 带来源的消息序列 | P0 读懂角色、结束原因及两次请求的差别。[V1](#v1) · [V4](#v4) |
| ③ 能力描述与选择 | 问题和候选 Schema → Tool Call | P0 能写定义并检查名称、ID、参数；P1 理解路由与选择各自的误差。[V2](#v2) |
| ④ 工具执行与业务服务 | 未可信的参数 → 获准的请求、可信结果或明确错误 | P0 能区分 Dispatcher、Adapter、Gateway、业务契约和覆盖规则。[V3](#v3) |
| ⑤ 状态与编排 | 先前行动和观察 → 继续、澄清或停止 | P0 能手写消息循环；P1 能解释 ReAct、Memory 与 Checkpoint。[V4](#v4) |
| ⑥ 执行约束与可信回答 | 当前证据、权限、剩余预算 → 可接受动作与终态 | P0 解释拒绝路径、期限、输出校验。[V5](#v5) |
| ⑦ 观测与评估 | Trace、答案和独立预期 → 可复核的结论 | P0 能评价结果、轨迹和安全；P1 能比较 Span、用量和批量指标。[V6](#v6) |

**P0 核心掌握**要求能解释并写出最小示例。**P1 理解机制**要求知道用途、工作方式和边界。**P2 建立认知**适用于 Transformer 内部结构、训练、RAG、MCP、多智能体等延伸领域；在 S01 学习阶段，能说清它们分别解决哪类问题即可。

### 模型基础速查

Tokenization 将文本转为 Token，工具定义、历史和结果都可能占用上下文窗口。较低 Temperature 通常减少采样随机性；能否给出事实准确的金额仍取决于外部证据。遇到无取数轨迹却精确报数的回答，需要同时检查模型幻觉与 Runtime 的证据门禁。

### 如何辨认文中的证据

| 标记 | 在手册里怎样读 |
|---|---|
| THEORY | 可以跨项目复用的机制，如无状态消息与执行预算 |
| EXAMPLE | 可在纸上或受控条件下推演的数据、代码与轨迹 |
| PROJECT | 可由此仓库的源码、契约或已确认记录复核的项目事实 |
| PRACTICE | 有实际执行记录的工程证据，按原记录的范围解释 |
| PROPOSAL | 讨论中的候选设计或参数，实施前仍需确定 |
| FUTURE | 用于理解演进方向的扩展场景 |

### 原六阶段如何对照八篇正文

模型 API 接入、请求与响应在 V1 第一次相遇，响应怎样成为下一轮上下文在 V4 展开。工具定义与调用对应 V2，工具执行对应 V3，原生循环及其控制对应 V4–V5，执行与评估对应 V6。V0 提出问题，V7 用新问题检验所学。

<a id="terms"></a>

## 附录 B　核心术语与中英文词典

### 模型基础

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

### 模型交互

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

### 工具调用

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

### 运行控制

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

### 多工具管理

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

### 框架与高级能力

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

### 六阶段讨论补充的术语

| 英文术语 | 中文含义 | 阅读时抓住的区别 |
|---|---|---|
| Provider / Base URL / Endpoint | 服务提供方／服务基址／接口 | 分别回答由谁提供、发往哪里、要执行什么操作 |
| Serialization / Deserialization | 序列化／反序列化 | Python 对象与传输格式之间的转换；解析为对象后仍要校验 |
| Finish Reason / Usage | 生成结束原因／用量 | 前者帮助判断响应分支，后者用于统计调用消耗 |
| Model-facing Schema / Business Contract | 模型可见结构／业务契约 | 面向模型开放的参数可取后端契约的子集 |
| Dispatcher / Adapter / Gateway | 调度器／适配器／网关 | 依次处理放行与分派、表示转换、服务端接入与可信装配 |
| Authentication / Authorization | 认证／授权 | 一方验证调用凭据，另一方确定允许的操作与数据范围 |
| Trusted Context / DTO | 可信上下文／数据传输对象 | 上下文来自可信服务；DTO 描述跨边界传递的数据 |
| Half-open Interval / Analysis As Of | 左闭右开区间／分析参考时刻 | 前者定义取数边界，后者提供解释期间的可信时刻 |
| Result Projection / Grounding | 结果投影／基于证据作答 | 选取必要事实，再核对回答是否忠实于它们 |
| Run / Iteration / Step | 一次任务／一轮循环／一次步骤 | 执行一次任务可能涉及多次决策和多项外部操作 |
| Timeout / Deadline | 单项等待限制／最晚截止时刻 | 单项操作还要受整次 Run 的剩余时间约束 |
| Trace / Span / Metric | 执行链路／链路中的一段操作／汇总指标 | 分别用于还原任务、定位局部操作、比较多次运行 |
| Mock Transport / Smoke Test | 模拟传输层／真实链路抽查 | 一个用受控输入稳定检查分支，一个观察实际依赖能否走通 |
| Independent Oracle | 独立预期依据 | 从被测链路以外取得预期，防止工具与答案一起出错 |

<a id="wire"></a>

## 附录 C　跟随 call_001 阅读完整请求、响应与消息

**EXAMPLE**　以下是一条连续的 S01 教学记录。销售指标取自已归档的十月结果。模型 ID 是占位符，响应与调用标识、Token 计数是教学值。模型报文保留这次交互所需字段，省略供应商的可选元数据与网络认证头。可以把两次请求并排，逐条数 Messages。

### C1　V2 传给 ask 的工具定义

V1 调用的是模型服务的 Chat Completions 接口。原始 HTTP 使用 POST，凭据放在 Authorization Header，JSON Body 放入模型 ID、消息与生成参数；SDK 完成序列化与响应解析。四种 role 分别由应用（system）、用户（user）、模型（assistant）和工具执行程序（tool）提供。固定 system 消息可从角色、任务范围、用工具的时机、数据依据、失败处理、输出格式六个角度检查。

[V2 完整定义](#v2)可与下方请求的 `tools[0]` 逐字段对照。

### C2　第一次模型请求与响应

```json
{
  "model": "<实际配置的模型ID>",
  "stream": false,
  "max_tokens": 1024,
  "thinking": {
    "type": "disabled"
  },
  "messages": [
    {
      "role": "system",
      "content": "你是企业销售分析助手。根据成功的销售工具结果，用中文回答统计期间、金额、币种和订单数。缺少证据时说明原因。"
    },
    {
      "role": "user",
      "content": "2026年10月的销售额是多少，有多少订单？"
    }
  ],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_sales_metrics",
        "description": "按明确期间查询已支付订单的销售额和订单数。",
        "parameters": {
          "type": "object",
          "properties": {
            "scope": {
              "type": "object",
              "properties": {},
              "additionalProperties": false
            },
            "currentPeriod": {
              "type": "object",
              "properties": {
                "start": {
                  "type": "string",
                  "description": "含时区的起点，计入统计"
                },
                "endExclusive": {
                  "type": "string",
                  "description": "含时区的终点，不计入统计"
                }
              },
              "required": [
                "start",
                "endExclusive"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "scope",
            "currentPeriod"
          ],
          "additionalProperties": false
        }
      }
    }
  ],
  "tool_choice": "auto"
}
```

```json
{
  "id": "demo-response-1",
  "model": "<实际配置的模型ID>",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": null,
        "tool_calls": [
          {
            "id": "call_001",
            "type": "function",
            "function": {
              "name": "get_sales_metrics",
              "arguments": "{\"scope\":{},\"currentPeriod\":{\"start\":\"2026-10-01T00:00:00+08:00\",\"endExclusive\":\"2026-11-01T00:00:00+08:00\"}}"
            }
          }
        ]
      },
      "finish_reason": "tool_calls"
    }
  ],
  "usage": {
    "prompt_tokens": 450,
    "completion_tokens": 72,
    "total_tokens": 522
  }
}
```

外层 `id` 标识模型响应，内层 `call_001` 标识调用，二者不可互换。V1 的 `model_dump(exclude_none=True)` 会略去空的 `content`，完整保留调用 ID、名称和参数。

### C3　Node 收到的业务请求与成功 DTO

请求路径为 `POST /internal/tools/get_sales_metrics`。解码上一步的 `arguments` 后，Body 如下。内部令牌由固定客户端从可信配置添加。

```json
{
  "scope": {},
  "currentPeriod": {
    "start": "2026-10-01T00:00:00+08:00",
    "endExclusive": "2026-11-01T00:00:00+08:00"
  }
}
```

```json
{
  "status": "ok",
  "tool": "get_sales_metrics",
  "context": {
    "analysisId": "demo-analysis",
    "analysisAsOf": "2026-11-15T12:00:00.000Z",
    "datasetVersion": "m1.3-sales-data-v1",
    "metricDefinitionVersion": "m1.4-sales-metrics-v1",
    "calculationVersion": "m1.4-02-sales-tools-v1",
    "timezone": "Asia/Shanghai",
    "currency": "CNY",
    "metric": "paid_sales_amount",
    "scope": {},
    "comparisonMode": "single",
    "comparisonBasis": null,
    "currentPeriod": {
      "start": "2026-09-30T16:00:00.000Z",
      "endExclusive": "2026-10-31T16:00:00.000Z"
    },
    "baselinePeriod": null,
    "baselineTruncated": false,
    "coverageStatus": "complete"
  },
  "current": {
    "salesAmount": "2483540.00",
    "orderCount": "369",
    "averageOrderValue": "6730.46"
  },
  "baseline": null,
  "change": null,
  "matching": {
    "current": "has_orders",
    "baseline": null
  },
  "warnings": []
}
```

### C4　第二次模型请求与最终响应

第一条 tool 消息中的 `content` 是序列化后的 JSON 文本。`call_001` 把它关联到上条 assistant 消息；`demo-analysis` 留在业务侧追溯。本轮已用完单工具机会，因此不再提供工具定义。

```json
{
  "model": "<实际配置的模型ID>",
  "stream": false,
  "max_tokens": 1024,
  "thinking": {
    "type": "disabled"
  },
  "messages": [
    {
      "role": "system",
      "content": "你是企业销售分析助手。根据成功的销售工具结果，用中文回答统计期间、金额、币种和订单数。缺少证据时说明原因。"
    },
    {
      "role": "user",
      "content": "2026年10月的销售额是多少，有多少订单？"
    },
    {
      "role": "assistant",
      "tool_calls": [
        {
          "id": "call_001",
          "type": "function",
          "function": {
            "name": "get_sales_metrics",
            "arguments": "{\"scope\":{},\"currentPeriod\":{\"start\":\"2026-10-01T00:00:00+08:00\",\"endExclusive\":\"2026-11-01T00:00:00+08:00\"}}"
          }
        }
      ]
    },
    {
      "role": "tool",
      "tool_call_id": "call_001",
      "content": "{\"period\":\"2026年10月\",\"currency\":\"CNY\",\"salesAmount\":\"2483540.00\",\"orderCount\":\"369\"}"
    }
  ]
}
```

```json
{
  "id": "demo-response-2",
  "model": "<实际配置的模型ID>",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "2026年10月，已支付销售额为2,483,540.00元（CNY），共369单。"
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 580,
    "completion_tokens": 35,
    "total_tokens": 615
  }
}
```

### C5　对照两个不同层次的错误

两个教学错误体分别是：

```json
{"status":"error","code":"UNAUTHORIZED","message":"Unauthorized."}
```

```json
{"status":"error","tool":"get_sales_metrics","code":"COVERAGE_INSUFFICIENT","message":"The requested period is not fully covered.","analysisId":"demo-analysis","retryable":false}
```

前者没有业务调用的字段，后者携带业务工具名、分析 ID 和可重试标记。对比成功 DTO，两个错误都不能投影为销售额零。若要交给模型解释，只能在任务允许、预算充足且错误已经脱敏的情况下回传。

<a id="code-map"></a>

## 附录 D　从理论读到项目代码

读前两行时注意，模型侧只有健康服务已落地。V1–V6 中的 Python 函数名描述教学程序的职责。沿业务请求向下阅读时，下面的链接指向仓库已有文件。

| 从哪一篇出发 | 在项目中追哪一件事 | 用什么核对 |
|---|---|---|
| V1 模型接入与 Messages | Python 服务目前提供哪些能力，模型接入为何仍属教学 | [Python 入口](../../apps/agent/app/main.py) · [健康检查测试](../../apps/agent/tests/test_health.py) |
| V2 工具定义与选择 | 对照 `SalesQuery`、`Period` 和返回 DTO；手册的模型子集更窄 | [共享契约](../../packages/shared/src/sales.ts) |
| V3 Dispatcher 与 Adapter | Python 候选参数通过哪一层后，Node 才能按业务对象读取 | [请求路由与错误映射](../../apps/api/src/app.ts) · [HTTP 网关测试](../../apps/api/tests/sales/sales-gateway.test.ts) |
| V3 可信身份与覆盖 | 看 `createSalesMetricsGateway` 注入上下文、`prepareAnalysis` 检查窗口 | [网关装配](../../apps/api/src/sales/gateway.ts) · [分析上下文](../../apps/api/src/sales/context.ts) |
| V3 参数与确定性计算 | 看 `validateSalesQuery`、`createSalesTools` 及 Repository 如何衔接 | [参数校验](../../apps/api/src/sales/validation.ts) · [销售工具](../../apps/api/src/sales/tools.ts) · [Repository](../../apps/api/src/sales/repository.ts) |
| V4 消息配对与 V5 运行控制 | 对照冻结时点的 V1.0 契约与后续 Main 工程验收 | [S01-A 冻结规范](../milestones/AGENT_S01_IMPLEMENTATION_SPEC.md) · [验收归档](../milestones/AGENT_S01_A_01_ACCEPTANCE.md) |
| V6 Trace 与验收 | 分别核对十月独立预期、历史 HTTP 和最终真实 Agent 的模型消息与工具回传证据 | [月份诊断](../testing/M1.3_DIAGNOSTICS.json) · [网关验收记录](../ROADMAP.md#m14-03-accepted) · [S01-A 最终验收](../milestones/AGENT_S01_A_01_ACCEPTANCE.md) |

**沿源码做一次复核。** 从 `app.ts` 找到固定 POST 路由；再到 `gateway.ts` 看参考时刻从哪里来；最后打开 `M1.3_DIAGNOSTICS.json` 的 `monthly["2026-10"]`。回答「请求是谁发的」「数据统计到何时」「金额如何独立复算」要用三处不同的证据。

<a id="review"></a>

## 附录 E　学习路线、知识自测与实践检查清单

沿用原有五组学习练习。勾选记录个人掌握情况；可先读一篇，再遮住正文，根据一条原始消息或一份业务结果解释本篇新增的能力。

| 练习 | 回到教学程序 | 留下什么学习证据 |
|---|---|---|
| Hello LLM | [V0](#v0) → [V1](#v1) | 根据一条回复指出角色、结束原因和用量 |
| Hello Tool Calling | [V2](#v2) | 解码真实形状的 Tool Call，说明这时工具执行次数 |
| Hello Tool Execution | [V3](#v3) | 手工把参数与真实 SalesQuery 对齐 |
| Hello Agent | [V4](#v4) → [V5](#v5) | 写出第二次请求的角色序列，解释成功与失败终态 |
| 多工具与框架进阶 | [V6](#v6) → [V7](#v7) | 给出选工具、轨迹、权限与答案各自的判据 |

### 五个最小实验怎样隔离变量

| 实验 | 只改变什么 | 观察到什么才算完成 |
|---|---|---|
| ① Hello LLM | 普通中文问题，不提供工具 | 一条有效文本、结束原因和用量；模型 1 次、工具 0 次 |
| ② Hello Tool Calling | 加入销售问题和工具 Schema，停在调用提议 | `auto` 选出的名称、ID、可解码参数；模型 1 次、工具 0 次 |
| ③ Tool Execution | 向 Dispatcher 输入保存的调用，以 Mock Transport 演练成功、401 和畸形 DTO | 比较已发送 Body、响应校验、错误映射；离线演练不消耗真实额度 |
| ④ Native Agent Loop | 用同一固定问题将模型、业务服务和第二轮回传串起 | 轨迹可还原，成功 Run 至多 2 次模型、1 次工具 |
| ⑤ Execution & Evaluation | 复用一条脱敏轨迹，分别改变单位、终态或认证证据 | 相应判据能独立失败；离线重放可重复，不需再次查询 |

两个枢纽是「有提议但尚未执行」和「工具成功但答案仍可能错误」。按此前讨论，两次单模型学习实验与最多三次完整 Run 的上限合计恰为 8 次模型、3 次工具。独立真实工具抽查或失败重试也要从同一累计额度中扣除；离线模拟不产生新的真实请求。

### Hello LLM

目标：完成第一次真实模型请求。

- [ ] 理解 LLM、Token 和 Context Window。
- [ ] 理解 API 与 SDK 的区别。
- [ ] 理解 System Prompt 和 User Message。
- [ ] 理解 Chat Completion 与无状态请求。
- [ ] 能够阅读模型原始 Response。

### Hello Tool Calling

目标：观察模型真实生成 Tool Call。

- [ ] 理解 Tool Definition 与 Tool Implementation。
- [ ] 理解 JSON Schema。
- [ ] 理解 Tool Call 与 Tool Arguments。
- [ ] 理解 Tool Choice。
- [ ] 能够独立编写简单工具定义。
- [ ] 能够解释模型如何选择工具。

### Hello Tool Execution

目标：执行真实 Node 业务工具。

- [ ] 理解 Tool Registry。
- [ ] 理解 Tool Dispatcher。
- [ ] 理解 Tool Executor。
- [ ] 理解 Tool Result。
- [ ] 理解参数校验与可信权限边界。
- [ ] 能够解释 Python 与 Node 的职责区别。

### Hello Agent

目标：完成原生 Agent Loop。

- [ ] 理解 Agent 与 LLM 的区别。
- [ ] 理解 Agent Runtime。
- [ ] 理解 Messages List 与 State。
- [ ] 理解 Tool Message 与 Tool Call ID。
- [ ] 理解 Agent Loop 与终止条件。
- [ ] 理解超时和最大调用次数。
- [ ] 能够独立解释完整 S01 执行链路。
- [ ] 能够尝试编写最小原生 Agent。

### 多工具与框架进阶

- [ ] 理解 Tool Selection 与 Tool Routing。
- [ ] 理解 Tool Catalog 与动态工具发现。
- [ ] 理解多步骤 Agent。
- [ ] 理解 ReAct。
- [ ] 理解 LangChain 与 LangGraph 的区别。
- [ ] 理解 StateGraph、Node、Edge 和 Conditional Edge。
- [ ] 理解 Checkpoint、Tracing 和 Eval。

### 知识自测题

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
19. 模型提出两个 Tool Call，Runtime 在发送 HTTP 前拒绝整批。模型请求、工具请求和实际执行应各记几次？
20. 工具请求收到 504，怎样根据响应判断是网关期限还是业务查询超时？现有信息能否确定数据库已取消查询？
21. 数据截至上海时间 11 月 15 日 20:00。若用户问「整个十一月的销售额」，为什么不能把截至该日的结果当成整月答案？
22. 模型答案与工具结果完全一致，还有哪一项业务正确性没有验证？十月样本的独立依据在哪里？
23. 如何用 Run ID、Tool Call ID 和 Analysis ID 定位「工具查了十月，回答却说是十一月」的问题？

**自查线索。** 第 19 题中，这一轮有一次模型请求、两项调用提议、零次工具执行。第 20、21 题对照 [V3 查询边界](#relative-period) 和 [V5 执行期限](#budgets)。第 22、23 题沿 [V6 四种运行](#four-runs) 和 [C2–C4 报文](#wire)重建证据链。

### 六阶段实践检查

**模型接入**

- [ ] 画出服务地址、请求路径、凭据、请求体和响应的流向。
- [ ] 能指出哪一行触发远程请求，解释输入与输出 Token 如何分别计量。

**消息与响应**

- [ ] 从一条原始响应中找到候选消息、结束原因和用量。
- [ ] 能写出两轮的角色顺序，并说明半截 arguments 为什么要拒绝。

**工具定义与选择**

- [ ] 为一个明确期间读出必填字段、可选能力和拒绝条件。
- [ ] 能从实际生成的 ID、工具名和解码后的参数判断 Hello Tool Calling 是否达到学习目标。

**工具执行**

- [ ] 拿一条合法 Tool Call，演示它怎样变成仅含 SalesQuery 的 HTTP Body，再说明 DTO 中哪些字段给模型。
- [ ] 能区分 401、覆盖不足、合法零销售和结构不符的 200，并指出各自是否产生业务证据。

**原生循环**

- [ ] 分别画出成功、首次直接报数和第二轮再次请求工具的状态与次数。
- [ ] 能说明工具提出、工具尝试、结果可用和 Run 完成分别发生在哪一步。

**运行与评估**

- [ ] 用一条 Trace 和独立业务预期还原从用户提问到最终显示的证据链。
- [ ] 能构造一个答案文字看似正确但实际验收应失败的样例，并写出对应评分依据。

<a id="notes"></a>

## 附录 F　学习记录与版本演进

### 文档版本记录

| 版本 | 日期 | 内容 |
|---|---|---|
| V1.0 | 2026-11-24 | Agent 基础、Tool Calling、原生 Loop、多工具管理与 S01 学习路线 |
| V1.1 | 2026-11-25 | 补充请求与响应、工具执行与可信上下文、State 与预算、销售契约、运行追踪与评估；将跨章节示例统一到十月查询 |
| V1.2 | 2026-11-25 | 按六个学习阶段组织正文，补充原始请求与响应、分层校验、工具派发、状态与期限演算、CLI 轨迹和分层评估案例 |
| V2.0 | 2026-11-25 | 以十月查询串起 V0–V7，加入运行与工程双闭环、端到端报文、三类判据及源码阅读索引；保留原学习清单与自测题 |
| V2.1 | 2026-11-25 | 在 V0–V7 原主线上深化模型与状态理论，补入五级实验、章末回顾，并修正响应一致性、跨 Run 预算、最终答案校验与评估证据 |

### 本版核对范围

V2.1 的 PROJECT 内容核对了 [Python 健康入口](../../apps/agent/app/main.py)、[Node 路由和认证](../../apps/api/src/app.ts)、[服务端销售工具](../../apps/api/src/sales/tools.ts)、[可信上下文装配](../../apps/api/src/sales/gateway.ts)及[共享 DTO](../../packages/shared/src/sales.ts)。PRACTICE 的十月数值对照 [M1.3 月度记录](../testing/M1.3_DIAGNOSTICS.json)与 [M1.4-03 历史 HTTP 复审](../ROADMAP.md#m14-03-accepted)。本文中的 Python Agent、判分器、认证事件和报文轨迹是教学示例；复审记录覆盖的实际调用到 Node 网关为止。

### 学习资料

- 讨论来源为 2026-11-24 至 2026-11-25 关于 API 接入、消息、工具调用与执行、业务契约和原生循环评估的对话，以及当日关于 V2.0 的问题驱动重构建议。[Main - Chat｜讨论和决策](https://chatgpt.com/c/6af2d944-c11c-83ee-89c0-dd4805d7bff9)
- 阅读固定月份案例时，可并排查看 Node 实际接受的参数、返回的字段以及独立业务预期。[参数校验](../../apps/api/src/sales/validation.ts) · [共享契约](../../packages/shared/src/sales.ts) · [月份诊断](../testing/M1.3_DIAGNOSTICS.json)

### 学习笔记模板

学习日期：

对应的学习阶段：

学习主题：

相关源码：

新掌握的概念：

仍然存在的疑问：

实际运行与观察结果：

能够独立复述的知识：

下一步学习目标：

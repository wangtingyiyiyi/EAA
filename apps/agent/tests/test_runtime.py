from __future__ import annotations

import json

import pytest

from app.contracts import ModelReply, Period, SalesEvidence, ToolCall, RunStatus
from app.observability import TraceWriter
from app.runtime import NativeRuntime, production_worker, render_answer, validate_final_answer


PERIOD = Period("2026-09-30T16:00:00.000Z", "2026-10-31T16:00:00.000Z")
EVIDENCE = SalesEvidence(
    analysis_id="11111111-1111-4111-8111-111111111111",
    analysis_as_of="2026-11-15T12:00:00.000Z", dataset_version="dataset",
    metric_definition_version="metric", calculation_version="calculation",
    current_period=PERIOD, timezone="Asia/Shanghai", currency="CNY", metric="paid_sales_amount",
    coverage_status="complete", sales_amount="2483540.00", order_count="369",
    average_order_value="6730.46", matching="has_orders", warnings=(), tool_call_id="call_1",
)


class FakeModel:
    def __init__(self, second_content: str | None = None, model1: str | None = "deepseek-flash",
                 model2: str | None = "deepseek-flash-v2", call_id: str = "call_1"):
        self.requests = []
        self.model1, self.model2 = model1, model2
        self.call_id = call_id
        self.second_content = second_content or json.dumps({
            "metric": "paid_sales_amount", "currency": "CNY",
            "currentPeriod": PERIOD.as_wire(), "salesAmount": "2483540.00", "orderCount": "369",
        })

    def first_round(self, messages):
        self.requests.append((1, list(messages)))
        return ModelReply("r1", "tool_calls", None, (ToolCall(self.call_id, "get_sales_metrics", json.dumps({
            "currentPeriod": {"start": "2026-10-01T00:00:00+08:00", "endExclusive": "2026-11-01T00:00:00+08:00"}
        })),), None, self.model1)

    def second_round(self, messages):
        self.requests.append((2, list(messages)))
        return ModelReply("r2", "stop", self.second_content, (), None, self.model2)


class FakeAdapter:
    def __init__(self):
        self.calls = []

    def execute(self, period, tool_call_id):
        self.calls.append((period, tool_call_id))
        return EVIDENCE


def test_native_two_round_loop_uses_same_tool_call_id_and_evidence() -> None:
    model, adapter = FakeModel(), FakeAdapter()
    result = NativeRuntime(model=model, adapter=adapter).run("2026年10月的销售额是多少，有多少订单？")
    assert result.status is RunStatus.COMPLETED
    assert result.model_attempts == 2 and result.tool_attempts == 1
    assert result.answer == "2026 年 10 月已支付销售额为 ¥2,483,540.00，订单数为 369 笔。"
    assert len(adapter.calls) == 1 and adapter.calls[0][1] == "call_1"
    second_messages = model.requests[1][1]
    assert second_messages[-2]["tool_calls"][0]["id"] == "call_1"
    assert second_messages[-1]["tool_call_id"] == "call_1"
    assert json.loads(second_messages[-1]["content"])["current"]["salesAmount"] == "2483540.00"


def test_native_runtime_emits_minimal_business_evidence_events_without_secrets(tmp_path) -> None:
    events = []
    writer = TraceWriter(tmp_path / "traces", "run-model-evidence")
    def persist(event, phase, data):
        events.append((event, phase, data))
        writer.write(event, phase, data)
    result = NativeRuntime(model=FakeModel(), adapter=FakeAdapter(),
                           emit=persist).run(
                               "2026年10月的销售额是多少，有多少订单？", "run-events")
    writer.close()
    assert result.status is RunStatus.COMPLETED
    names = [event[0] for event in events]
    assert names == ["model.request.started", "model.request.completed", "model.response.validated", "tool.call.proposed",
                     "tool.call.validated", "tool.execution.started", "tool.execution.completed",
                     "tool.response.validated", "evidence.accepted", "message.tool.appended",
                     "model.request.started", "model.request.completed", "model.response.validated",
                     "answer.validation.completed"]
    assert events[5][2]["request"]["scope"] == {}
    assert events[-1][2]["finalSalesAnswer"]["salesAmount"] == "2483540.00"
    completions = [data for event, _, data in events if event == "model.request.completed"]
    assert [item["model"] for item in completions] == ["deepseek-flash", "deepseek-flash-v2"]
    assert all(isinstance(item["latencyMs"], int) and item["latencyMs"] >= 0 for item in completions)
    tool_completed = next(data for event, _, data in events if event == "tool.execution.completed")
    assert isinstance(tool_completed["latencyMs"], int) and tool_completed["latencyMs"] >= 0
    persisted = [json.loads(line) for line in (tmp_path / "traces" / "run-model-evidence.jsonl").read_text().splitlines()]
    persisted_models = [item["data"]["model"] for item in persisted if item["event"] == "model.request.completed"]
    assert persisted_models == ["deepseek-flash", "deepseek-flash-v2"]
    assert all("Authorization" not in repr(data) and "api_key" not in repr(data) for _, _, data in events)


def test_native_runtime_latency_uses_injected_monotonic_clock() -> None:
    class StepClock:
        def __init__(self): self.value = 0.0
        def __call__(self):
            self.value += 0.01
            return self.value
    events = []
    result = NativeRuntime(model=FakeModel(), adapter=FakeAdapter(), clock=StepClock(),
                           emit=lambda event, phase, data: events.append((event, phase, data))).run("question", "run-latency")
    assert result.status is RunStatus.COMPLETED
    models = [data["latencyMs"] for event, _, data in events if event == "model.request.completed"]
    tool = next(data["latencyMs"] for event, _, data in events if event == "tool.execution.completed")
    assert all(value > 0 for value in models) and tool > 0


@pytest.mark.parametrize("model1,model2", [
    (None, "deepseek-flash-v2"), ("deepseek-flash", None), (None, None),
    ("not a model", "deepseek-flash-v2"), (123, "deepseek-flash-v2"),
])
def test_invalid_or_missing_supplier_model_is_not_persisted(model1, model2) -> None:
    events = []
    result = NativeRuntime(model=FakeModel(model1=model1, model2=model2), adapter=FakeAdapter(),
                           emit=lambda event, phase, data: events.append((event, phase, data))).run("question", "run-model-id")
    assert result.status is RunStatus.COMPLETED
    completions = [data for event, _, data in events if event == "model.request.completed"]
    for item, supplied in zip(completions, (model1, model2)):
        if supplied in {"deepseek-flash", "deepseek-flash-v2"}:
            assert item["model"] == supplied
        else:
            assert "model" not in item


def test_invalid_tool_batch_stops_before_gateway_and_model2() -> None:
    model, adapter = FakeModel(), FakeAdapter()
    def bad_first(_):
        return ModelReply("r1", "tool_calls", None, (
            ToolCall("a", "get_sales_metrics", "{}"), ToolCall("b", "get_sales_metrics", "{}")
        ), None)
    model.first_round = bad_first
    result = NativeRuntime(model=model, adapter=adapter).run("question")
    assert result.status is RunStatus.FAILED
    assert result.model_attempts == 1 and result.tool_attempts == 0
    assert adapter.calls == []


def test_final_answer_mismatch_is_not_repaired_or_rendered() -> None:
    model = FakeModel(second_content=json.dumps({
        "metric": "paid_sales_amount", "currency": "CNY", "currentPeriod": PERIOD.as_wire(),
        "salesAmount": "1.00", "orderCount": "369",
    }))
    result = NativeRuntime(model=model, adapter=FakeAdapter()).run("question")
    assert result.status is RunStatus.FAILED
    assert result.answer is None
    assert result.error and result.error.code == "ANSWER_VALIDATION_FAILED"


def test_final_answer_retains_raw_json_for_independent_trace_check() -> None:
    raw = '{\n  "metric":"paid_sales_amount","currency":"CNY","currentPeriod":{"start":"2026-09-30T16:00:00.000Z","endExclusive":"2026-10-31T16:00:00.000Z"},"salesAmount":"2483540.00","orderCount":"369"\n}'
    answer = validate_final_answer(raw, EVIDENCE)
    assert answer.sales_amount == "2483540.00"


@pytest.mark.parametrize("mutation", [
    lambda value: value.update(salesAmount="1.00"),
    lambda value: value.update(orderCount="1"),
    lambda value: value.update(currency="USD"),
    lambda value: value.update(metric="gross_sales"),
    lambda value: value.update(extra="reason"),
    lambda value: value.update(currentPeriod={"start": "2026-08-31T16:00:00.000Z", "endExclusive": "2026-09-30T16:00:00.000Z"}),
])
def test_final_answer_rejects_every_business_mismatch(mutation) -> None:
    value = {"metric": "paid_sales_amount", "currency": "CNY", "currentPeriod": PERIOD.as_wire(),
             "salesAmount": "2483540.00", "orderCount": "369"}
    mutation(value)
    with pytest.raises(Exception):
        validate_final_answer(json.dumps(value), EVIDENCE)


@pytest.mark.parametrize("raw", [
    '```json\n{"metric":"paid_sales_amount"}\n```',
    '{"metric":"paid_sales_amount","metric":"paid_sales_amount","currency":"CNY","currentPeriod":{},"salesAmount":"0.00","orderCount":"0"}',
    'answer: {"metric":"paid_sales_amount"}',
])
def test_final_answer_rejects_markdown_extra_text_and_duplicate_keys(raw: str) -> None:
    with pytest.raises(Exception):
        validate_final_answer(raw, EVIDENCE)


def test_equivalent_shanghai_and_utc_periods_validate_and_renderer_uses_only_facts() -> None:
    raw = json.dumps({"metric": "paid_sales_amount", "currency": "CNY",
        "currentPeriod": {"start": "2026-10-01T00:00:00+08:00", "endExclusive": "2026-11-01T00:00:00+08:00"},
        "salesAmount": "2483540.00", "orderCount": "369"})
    answer = validate_final_answer(raw, EVIDENCE)
    rendered = render_answer(answer)
    assert rendered == "2026 年 10 月已支付销售额为 ¥2,483,540.00，订单数为 369 笔。"
    assert "6730.46" not in rendered


def test_two_runs_do_not_share_messages_or_evidence() -> None:
    model = FakeModel()
    runtime = NativeRuntime(model=model, adapter=FakeAdapter())
    first = runtime.run("first", "run-1")
    second = runtime.run("second", "run-2")
    assert first.run_id != second.run_id
    first_messages = model.requests[0][1]
    second_messages = model.requests[2][1]
    assert first_messages[-1]["content"] == "first"
    assert second_messages[-1]["content"] == "second"
    assert len(second_messages) == 2


def test_rejected_sensitive_model_content_is_not_retained_or_reused() -> None:
    runtime = NativeRuntime(model=FakeModel(), adapter=FakeAdapter())
    assert runtime.run("valid").status is RunStatus.COMPLETED
    sentinel = "secret-api-key-sentinel"
    runtime.model = FakeModel(second_content=sentinel)
    result = runtime.run("invalid")
    assert result.status is RunStatus.FAILED and result.answer is None
    assert runtime.raw_final_content is None
    assert sentinel not in result.error.safe_message


def test_production_worker_command_selection_uses_fake_external_boundaries(trusted_env, monkeypatch) -> None:
    class Admission:
        def __init__(self, _connection, _run_id): self.calls = []
        def request(self, phase, attempt): self.calls.append(("request", phase, attempt)); return 999.0
        def complete(self, phase, attempt, outcome="succeeded"): self.calls.append(("complete", phase, attempt, outcome))

    class HelloModel:
        def __init__(self, **_kwargs): pass
        def close(self): pass
        def hello(self, _messages): return ModelReply("hello", "stop", "hello", (), None)
        def first_round(self, messages): return FakeModel().first_round(messages)
        def second_round(self, messages): return FakeModel().second_round(messages)

    class Gateway:
        def __init__(self, **_kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *_): pass
        def execute(self, _period, tool_call_id):
            return EVIDENCE.__class__(**{**EVIDENCE.__dict__, "tool_call_id": tool_call_id})

    monkeypatch.setattr("app.llm_client.DeepSeekClient", HelloModel)
    monkeypatch.setattr("app.gateway_client.GatewayClient", Gateway)
    monkeypatch.setattr("app.supervisor.WorkerAdmission", Admission)
    monkeypatch.setattr("os.environ", trusted_env)
    hello = production_worker(None, "run-hello", {"command": "hello-llm", "question": ""})
    calling = production_worker(None, "run-call", {"command": "hello-tool-calling", "question": "question"})
    run = production_worker(None, "run-full", {"command": "run", "question": "question"})
    assert hello["status"] == "completed" and hello["model_attempts"] == 1
    assert calling["tool_name"] == "get_sales_metrics" and calling["tool_attempts"] == 0
    assert run["status"] == "completed" and run["tool_attempts"] == 1


def test_actual_sdk_receives_complete_native_runtime_messages(monkeypatch) -> None:
    import httpx2
    from openai import OpenAI
    from app.llm_client import DeepSeekClient
    from app.tools import TOOL_DEFINITION, evidence_projection

    arguments = json.dumps({"currentPeriod": {"start": "2026-10-01T00:00:00+08:00",
                                               "endExclusive": "2026-11-01T00:00:00+08:00"}})
    final = json.dumps({"metric": "paid_sales_amount", "currency": "CNY",
        "currentPeriod": EVIDENCE.current_period.as_wire(), "salesAmount": EVIDENCE.sales_amount,
        "orderCount": EVIDENCE.order_count}, separators=(",", ":"))
    responses = [{
        "id": "native-r1", "object": "chat.completion", "created": 1, "model": "deepseek-flash",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": None,
            "tool_calls": [{"id": "call_1", "type": "function", "function": {
                "name": "get_sales_metrics", "arguments": arguments}}]}, "finish_reason": "tool_calls"}],
        "usage": {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
    }, {
        "id": "native-r2", "object": "chat.completion", "created": 1, "model": "deepseek-flash",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": final,
            "tool_calls": None}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 80, "completion_tokens": 25, "total_tokens": 105},
    }]
    bodies = []
    def handler(request):
        bodies.append(json.loads(request.content))
        return httpx2.Response(200, json=responses.pop(0), request=request)

    transport = httpx2.Client(transport=httpx2.MockTransport(handler), trust_env=False)
    sdk = OpenAI(api_key="fake", base_url="https://api.deepseek.com", max_retries=0, http_client=transport)
    client = DeepSeekClient(api_key="fake", base_url="https://api.deepseek.com", model="deepseek-flash", client=sdk)
    runtime = NativeRuntime(model=client, adapter=FakeAdapter())
    result = runtime.run("2026年10月的销售额是多少，有多少订单？", "run-sdk-native")
    transport.close()
    assert result.status is RunStatus.COMPLETED
    assert len(bodies) == 2
    first, second = bodies
    from app.prompts import SYSTEM_PROMPT
    assert first["messages"] == [{"role": "system", "content": SYSTEM_PROMPT},
                                  {"role": "user", "content": "2026年10月的销售额是多少，有多少订单？"}]
    assistant = second["messages"][-2]
    tool = second["messages"][-1]
    assert assistant == {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_1", "type": "function", "function": {"name": "get_sales_metrics", "arguments": arguments}}]}
    assert tool["role"] == "tool" and tool["tool_call_id"] == "call_1"
    assert json.loads(tool["content"]) == evidence_projection(EVIDENCE)
    assert second["messages"][0]["role"] == "system" and second["messages"][1]["role"] == "user"
    assert first["tool_choice"] == "auto" and second["tool_choice"] == "none"
    assert first["tools"] == second["tools"] == [TOOL_DEFINITION]
    assert second["response_format"] == {"type": "json_object"}
    for body in bodies:
        assert body["stream"] is False and body["max_tokens"] == 1024
        assert body["thinking"] == {"type": "disabled"}

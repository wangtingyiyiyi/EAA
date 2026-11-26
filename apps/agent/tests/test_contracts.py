from __future__ import annotations

import json
import os

import pytest
from importlib.metadata import version

from app.contracts import ContractError, Period, strict_json_loads
from app.llm_client import DeepSeekClient, ModelRequestError, normalize_reply
from app.tools import TOOL_DEFINITION, validate_tool_arguments


def test_tool_definition_exposes_only_current_period() -> None:
    parameters = TOOL_DEFINITION["function"]["parameters"]
    assert set(parameters["properties"]) == {"currentPeriod"}
    assert parameters["additionalProperties"] is False
    assert parameters["properties"]["currentPeriod"]["additionalProperties"] is False


def test_tool_arguments_accept_an_explicit_shanghai_natural_month() -> None:
    arguments = json.dumps({"currentPeriod": {
        "start": "2026-10-01T00:00:00+08:00",
        "endExclusive": "2026-11-01T00:00:00+08:00",
    }})
    assert validate_tool_arguments(arguments) == Period(
        start="2026-10-01T00:00:00+08:00",
        end_exclusive="2026-11-01T00:00:00+08:00",
    )


@pytest.mark.parametrize("arguments", [
    '{"currentPeriod":{"start":"2026-10-01T00:00:00+08:00","start":"2026-10-01T00:00:00+08:00","endExclusive":"2026-11-01T00:00:00+08:00"}}',
    '{"currentPeriod":{"start":"2026-10-01T00:00:00","endExclusive":"2026-11-01T00:00:00+08:00"}}',
    '{"currentPeriod":{"start":"2026-02-30T00:00:00+08:00","endExclusive":"2026-03-01T00:00:00+08:00"}}',
    '{"currentPeriod":{"start":"2026-10-02T00:00:00+08:00","endExclusive":"2026-11-01T00:00:00+08:00"}}',
    '{"currentPeriod":{"start":"2026-10-01T00:00:00+08:00","endExclusive":"2026-11-01T00:00:00+08:00"},"scope":{}}',
    '{"currentPeriod":{"start":"2026-10-01T00:00:00+08:00","endExclusive":"2026-11-01T00:00:00+08:00"},"baselinePeriod":{}}',
])
def test_tool_arguments_reject_unsafe_or_out_of_scope_shapes(arguments: str) -> None:
    with pytest.raises(ContractError):
        validate_tool_arguments(arguments)


@pytest.mark.parametrize("raw", ['{"x":NaN}', '{"x":Infinity}', '{"x":1,"x":2}'])
def test_strict_json_rejects_nonfinite_and_duplicate_values(raw: str) -> None:
    with pytest.raises(ContractError):
        strict_json_loads(raw)


def test_approved_openai_sdk_is_importable_at_the_locked_version() -> None:
    import openai

    assert openai.OpenAI is not None
    assert version("openai") == "3.59.0"


def test_two_round_sdk_request_serialization_is_exact_and_reuses_messages() -> None:
    class Message:
        content = None
        tool_calls = [type("Call", (), {"id": "call-1", "function": type(
            "Function", (), {"name": "get_sales_metrics", "arguments":
                '{"currentPeriod":{"start":"2026-10-01T00:00:00+08:00","endExclusive":"2026-11-01T00:00:00+08:00"}}'})()})()]
    class Completions:
        def __init__(self): self.requests = []
        def create(self, **kwargs):
            self.requests.append(kwargs)
            second = kwargs["tool_choice"] == "none"
            message = type("Message", (), {"content": '{"metric":"paid_sales_amount"}' if second else None,
                "tool_calls": [] if second else Message.tool_calls})()
            choice = type("Choice", (), {"finish_reason": "stop" if second else "tool_calls", "message": message})()
            return type("Response", (), {"id": f"response-{len(self.requests)}", "choices": [choice],
                "usage": None, "model": "deepseek-chat"})()
    completions = Completions()
    fake = type("Client", (), {"chat": type("Chat", (), {"completions": completions})()})()
    client = DeepSeekClient(api_key="fake", base_url="https://api.deepseek.com", model="deepseek-chat", client=fake)
    first_messages = [{"role": "system", "content": "fixed"}, {"role": "user", "content": "question"}]
    client.first_round(first_messages)
    second_messages = first_messages + [{"role": "assistant"}, {"role": "tool", "tool_call_id": "call-1"}]
    client.second_round(second_messages)
    first, second = completions.requests
    assert first["messages"] is first_messages and second["messages"] is second_messages
    assert first["tool_choice"] == "auto" and "response_format" not in first
    assert second["tool_choice"] == "none" and second["response_format"] == {"type": "json_object"}
    for request in (first, second):
        assert request["stream"] is False
        assert request["max_tokens"] == 1024
        assert request["extra_body"] == {"thinking": {"type": "disabled"}}
        assert request["tools"] == [TOOL_DEFINITION]


def test_installed_openai_sdk_serializes_both_rounds_over_httpx2_mocktransport(monkeypatch) -> None:
    import httpx2
    from openai import OpenAI

    args = json.dumps({"currentPeriod": {"start": "2026-10-01T00:00:00+08:00",
                                          "endExclusive": "2026-11-01T00:00:00+08:00"}})
    responses = [{
        "id": "sdk-r1", "object": "chat.completion", "created": 1, "model": "deepseek-chat",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": None,
            "tool_calls": [{"id": "call-sdk", "type": "function", "function": {
                "name": "get_sales_metrics", "arguments": args}}]}, "finish_reason": "tool_calls"}],
        "usage": {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18},
    }, {
        "id": "sdk-r2", "object": "chat.completion", "created": 1, "model": "deepseek-chat",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": '{"metric":"paid_sales_amount"}',
            "tool_calls": None}, "finish_reason": "stop"}], "usage": None,
    }]
    requests = []

    def handler(request):
        requests.append(json.loads(request.content))
        return httpx2.Response(200, json=responses.pop(0), request=request)

    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:9")
    transport = httpx2.Client(transport=httpx2.MockTransport(handler), trust_env=False)
    sdk = OpenAI(api_key="fake", base_url="https://api.deepseek.com", max_retries=0, http_client=transport)
    client = DeepSeekClient(api_key="fake", base_url="https://api.deepseek.com", model="deepseek-chat", client=sdk)
    first_messages = [{"role": "system", "content": "fixed"}, {"role": "user", "content": "question"}]
    first = client.first_round(first_messages)
    second_messages = first_messages + [{"role": "assistant", "tool_calls": [{"id": "call-sdk"}]},
                                        {"role": "tool", "tool_call_id": "call-sdk", "content": "{}"}]
    second = client.second_round(second_messages)
    transport.close()
    assert first.response_id == "sdk-r1" and first.tool_calls[0].id == "call-sdk"
    assert first.usage and first.usage.total_tokens == 18
    assert second.response_id == "sdk-r2" and second.usage is None
    assert requests[0]["tool_choice"] == "auto" and "response_format" not in requests[0]
    assert requests[1]["tool_choice"] == "none" and requests[1]["response_format"] == {"type": "json_object"}
    assert requests[1]["messages"] == second_messages
    for request in requests:
        assert request["stream"] is False
        assert request["max_tokens"] == 1024
        assert request["thinking"] == {"type": "disabled"}
        assert request["tools"] == [TOOL_DEFINITION]
    assert os.environ.get("HTTPS_PROXY") == "http://127.0.0.1:9"


def test_deepseek_constructor_uses_httpx2_trust_env_false_and_zero_retries(monkeypatch) -> None:
    import httpx2
    import openai

    captured = {}
    class Transport:
        def __init__(self, **kwargs): captured["transport"] = kwargs
        def close(self): pass
    def client_factory(**kwargs):
        captured["openai"] = kwargs
        return object()
    monkeypatch.setattr(httpx2, "Client", Transport)
    monkeypatch.setattr(openai, "OpenAI", client_factory)
    DeepSeekClient(api_key="fake", base_url="https://api.deepseek.com", model="deepseek-chat", timeout=20)
    assert captured["transport"]["trust_env"] is False
    assert captured["transport"]["follow_redirects"] is False
    assert captured["openai"]["max_retries"] == 0
    assert captured["openai"]["http_client"] is not None


def _response(*, finish="stop", content="text", calls=(), choices=True, usage=None):
    message = type("Message", (), {"content": content, "tool_calls": list(calls)})()
    choice = type("Choice", (), {"finish_reason": finish, "message": message})()
    return type("Response", (), {"id": "response-1", "choices": [choice] if choices else [],
                                  "usage": usage, "model": "deepseek-chat"})()


def test_llm_normalizer_accepts_text_and_unknown_usage() -> None:
    reply = normalize_reply(_response(), second_round=True, allow_text=True)
    assert reply.content == "text" and reply.usage is None


@pytest.mark.parametrize("response,second", [
    (_response(choices=False), True),
    (_response(finish="length"), True),
    (_response(finish="tool_calls", content=None, calls=()), False),
    (_response(finish="stop", content="invented"), False),
])
def test_llm_normalizer_rejects_empty_truncated_or_inconsistent_responses(response, second: bool) -> None:
    with pytest.raises(ContractError):
        normalize_reply(response, second_round=second)


def test_model_request_failure_is_not_retried() -> None:
    class Completions:
        calls = 0
        def create(self, **_kwargs):
            self.calls += 1
            raise RuntimeError("secret provider error")
    completions = Completions()
    fake = type("Client", (), {"chat": type("Chat", (), {"completions": completions})()})()
    client = DeepSeekClient(api_key="fake", base_url="https://api.deepseek.com", model="deepseek-chat", client=fake)
    with pytest.raises(ModelRequestError, match="Model request failed"):
        client.first_round([])
    assert completions.calls == 1

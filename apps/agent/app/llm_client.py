from __future__ import annotations

from typing import Any

from .contracts import ContractError, ModelReply, ModelUsage, ToolCall
from .tools import (BREAKDOWN_TOOL_DEFINITION, MONTH_TOOL_DEFINITION, QUARTER_TOOL_DEFINITION,
                    RANKING_TOOL_DEFINITION, TOOL_DEFINITION, V1_SALES_TOOL_DEFINITION)


MONTH_CONTROL_REPLIES = {"CLARIFY_MONTH", "UNSUPPORTED_QUERY"}


class ModelRequestError(RuntimeError):
    pass


class DeepSeekClient:
    def __init__(self, *, api_key: str, base_url: str, model: str, timeout: float = 20.0,
                 client: Any | None = None, relative_months: bool = False, allow_comparison: bool = False,
                 allow_ranking: bool = False, allow_decline: bool = False):
        self.model = model
        self.relative_months = relative_months or allow_comparison
        self.tool_definition = (V1_SALES_TOOL_DEFINITION if allow_comparison
                                else MONTH_TOOL_DEFINITION if relative_months else TOOL_DEFINITION)
        self.tools = [self.tool_definition, RANKING_TOOL_DEFINITION] if allow_ranking else [self.tool_definition]
        if allow_decline:
            self.tools.append(QUARTER_TOOL_DEFINITION)
        self.allow_decline = allow_decline
        self._owned_http_client = None
        if client is None:
            try:
                from openai import OpenAI
                import httpx2
            except ImportError as error:
                raise ModelRequestError("Approved OpenAI SDK is unavailable") from error
            transport = httpx2.Client(
                timeout=httpx2.Timeout(timeout, connect=min(3.0, timeout), pool=min(1.0, timeout)),
                trust_env=False, follow_redirects=False,
            )
            self._owned_http_client = transport
            client = OpenAI(api_key=api_key, base_url=base_url, timeout=timeout,
                            max_retries=0, http_client=transport)
        self._client = client

    def close(self) -> None:
        if self._owned_http_client is not None:
            self._owned_http_client.close()
            self._owned_http_client = None

    def __enter__(self) -> "DeepSeekClient":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _request(self, *, messages: list[dict[str, Any]], second_round: bool,
                 followup: bool = False) -> ModelReply:
        tools = [BREAKDOWN_TOOL_DEFINITION] if followup else self.tools
        if second_round and self.allow_decline and len(messages) == 6:
            tools = [*tools, BREAKDOWN_TOOL_DEFINITION]
        request: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "tools": tools,
            "tool_choice": "none" if second_round else "auto",
            "stream": False,
            "max_tokens": 1024,
            "extra_body": {"thinking": {"type": "disabled"}},
        }
        if second_round:
            request["response_format"] = {"type": "json_object"}
        try:
            response = self._client.chat.completions.create(**request)
        except Exception as error:
            raise ModelRequestError("Model request failed") from error
        return normalize_reply(response, second_round=second_round, allow_month_control=self.relative_months)

    def first_round(self, messages: list[dict[str, Any]]) -> ModelReply:
        return self._request(messages=messages, second_round=False)

    def second_round(self, messages: list[dict[str, Any]]) -> ModelReply:
        return self._request(messages=messages, second_round=True)

    def choose_breakdown(self, messages: list[dict[str, Any]]) -> ModelReply:
        return self._request(messages=messages, second_round=False, followup=True)

    def hello(self, messages: list[dict[str, Any]]) -> ModelReply:
        try:
            response = self._client.chat.completions.create(
                model=self.model, messages=messages, stream=False, max_tokens=1024,
                extra_body={"thinking": {"type": "disabled"}},
            )
        except Exception as error:
            raise ModelRequestError("Model request failed") from error
        return normalize_reply(response, second_round=True, allow_text=True)


def normalize_reply(response: Any, *, second_round: bool, allow_text: bool = False,
                    allow_month_control: bool = False) -> ModelReply:
    choices = getattr(response, "choices", None)
    if not isinstance(choices, list) or len(choices) != 1:
        raise ContractError("Model response must contain exactly one choice")
    choice = choices[0]
    finish = getattr(choice, "finish_reason", None)
    message = getattr(choice, "message", None)
    if not isinstance(finish, str) or message is None:
        raise ContractError("Model response is incomplete")
    calls: list[ToolCall] = []
    for call in getattr(message, "tool_calls", None) or []:
        function = getattr(call, "function", None)
        call_id = getattr(call, "id", None)
        name = getattr(function, "name", None)
        arguments = getattr(function, "arguments", None)
        if not all(isinstance(value, str) for value in (call_id, name, arguments)):
            raise ContractError("Malformed model tool call")
        calls.append(ToolCall(call_id, name, arguments))
    content = getattr(message, "content", None)
    if content is not None and not isinstance(content, str):
        raise ContractError("Model content is not text")
    if second_round or allow_text:
        if finish != "stop" or not isinstance(content, str) or not content or calls:
            raise ContractError("Final model response is not a normal text completion")
    elif not (allow_month_control and finish == "stop" and not calls and content in MONTH_CONTROL_REPLIES):
        if finish != "tool_calls" or content not in {None, ""} or len(calls) != 1:
            raise ContractError("First model response must contain one tool call")
    usage_obj = getattr(response, "usage", None)
    usage = None if usage_obj is None else ModelUsage(
        getattr(usage_obj, "prompt_tokens", None),
        getattr(usage_obj, "completion_tokens", None),
        getattr(usage_obj, "total_tokens", None),
    )
    response_id = getattr(response, "id", None)
    if not isinstance(response_id, str) or not response_id:
        raise ContractError("Model response has no ID")
    return ModelReply(response_id, finish, content, tuple(calls), usage, getattr(response, "model", None))

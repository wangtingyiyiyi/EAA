from __future__ import annotations

from typing import Any

import httpx

from .contracts import ContractError, RegionRankingEvidence, RegionRankingIntent, SalesEvidence, strict_json_loads
from .decline import DeclineBreakdown, build_breakdown
from .ranking import build_ranking_evidence
from .tools import (BREAKDOWN_ROUTE, QUARTER_ROUTE, BreakdownIntent, QuarterIntent, RANKING_GATEWAY_TOOL,
                    RANKING_ROUTE, SalesSelection, TOOL_NAME, build_sales_evidence, sales_request)


class GatewayRequestError(RuntimeError):
    def __init__(self, code: str, safe_message: str):
        super().__init__(safe_message)
        self.code = code
        self.safe_message = safe_message


class GatewayClient:
    def __init__(self, *, url: str, token: str, timeout_seconds: float = 14.0, transport: httpx.BaseTransport | None = None):
        timeout = httpx.Timeout(timeout_seconds, connect=min(3.0, timeout_seconds), pool=min(1.0, timeout_seconds))
        self._url = url
        self.last_http_status: int | None = None
        self.last_response: dict[str, Any] | None = None
        self._client = httpx.Client(
            timeout=timeout, follow_redirects=False, trust_env=False, transport=transport,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )

    def execute(self, period: SalesSelection, tool_call_id: str) -> SalesEvidence | RegionRankingEvidence | DeclineBreakdown:
        self.last_http_status = None
        self.last_response = None
        route = {RegionRankingIntent: RANKING_ROUTE, QuarterIntent: QUARTER_ROUTE, BreakdownIntent: BREAKDOWN_ROUTE}.get(type(period))
        url = httpx.URL(self._url).copy_with(path=route) if route else self._url
        try:
            response = self._client.post(url, json=sales_request(period))
        except httpx.TimeoutException as error:
            raise GatewayRequestError("GATEWAY_TIMEOUT", "业务工具调用超时，本次查询未完成。") from error
        except httpx.HTTPError as error:
            raise GatewayRequestError("TRANSPORT_ERROR", "无法连接业务工具，本次查询未完成。") from error
        if response.is_redirect:
            self.last_http_status = response.status_code
            raise GatewayRequestError("GATEWAY_ERROR", "业务工具拒绝重定向，本次查询未完成。")
        self.last_http_status = response.status_code
        if response.status_code != 200:
            tool = RANKING_GATEWAY_TOOL if isinstance(period, (RegionRankingIntent, BreakdownIntent)) else TOOL_NAME
            raise _gateway_error(response, tool=tool)
        try:
            value = strict_json_loads(response.text)
            if isinstance(period, RegionRankingIntent):
                evidence = build_ranking_evidence(value)
            elif isinstance(period, BreakdownIntent):
                evidence = build_breakdown(value, period.comparison, period.dimension)
            else:
                evidence = build_sales_evidence(response.text, response.status_code, period, tool_call_id)
            self.last_response = value if isinstance(value, dict) else None
            return evidence
        except ContractError as error:
            raise GatewayRequestError("TOOL_RESPONSE_INVALID", "业务响应未通过契约校验，本次查询未完成。") from error

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "GatewayClient":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


def _gateway_error(response: httpx.Response, *, tool: str = TOOL_NAME) -> GatewayRequestError:
    try:
        value = strict_json_loads(response.text)
    except ContractError as error:
        raise GatewayRequestError("GATEWAY_ERROR", "业务工具返回未知错误，本次查询未完成。") from error
    if not isinstance(value, dict):
        raise GatewayRequestError("GATEWAY_ERROR", "业务工具返回未知错误，本次查询未完成。")
    if set(value) == {"status", "code", "message"}:
        if value["status"] != "error" or not all(isinstance(value[k], str) for k in ("code", "message")):
            raise GatewayRequestError("GATEWAY_ERROR", "业务工具返回未知错误，本次查询未完成。")
        allowed = {
            400: {"INVALID_JSON"}, 401: {"UNAUTHORIZED"}, 413: {"PAYLOAD_TOO_LARGE"},
            415: {"UNSUPPORTED_MEDIA_TYPE"}, 503: {"SERVICE_UNAVAILABLE"}, 504: {"GATEWAY_TIMEOUT"},
        }
        if value["code"] not in allowed.get(response.status_code, set()):
            raise GatewayRequestError("GATEWAY_ERROR", "业务工具错误状态不一致，本次查询未完成。")
        return GatewayRequestError(value["code"], "业务工具拒绝请求，本次查询未完成。")
    if set(value) == {"status", "tool", "code", "message", "analysisId", "retryable"}:
        codes = {
            400: {"INVALID_ARGUMENT", "INVALID_SCOPE", "INCOMPARABLE_PERIODS", "COVERAGE_INSUFFICIENT"},
            403: {"FORBIDDEN"}, 503: {"COVERAGE_UNKNOWN", "RECONCILIATION_FAILED", "DATA_SOURCE_UNAVAILABLE"},
            504: {"QUERY_TIMEOUT"},
        }
        if value["status"] != "error" or value["tool"] != tool or value["code"] not in codes.get(response.status_code, set()):
            raise GatewayRequestError("GATEWAY_ERROR", "业务工具错误状态不一致，本次查询未完成。")
        if not isinstance(value["message"], str) or not isinstance(value["retryable"], bool) or not (value["analysisId"] is None or isinstance(value["analysisId"], str)):
            raise GatewayRequestError("GATEWAY_ERROR", "业务工具错误结构无效，本次查询未完成。")
        expected_retry = value["code"] in {"QUERY_TIMEOUT", "DATA_SOURCE_UNAVAILABLE"}
        if value["retryable"] is not expected_retry:
            raise GatewayRequestError("GATEWAY_ERROR", "业务工具错误结构无效，本次查询未完成。")
        return GatewayRequestError(value["code"], "业务查询失败，本次没有可信结果。")
    raise GatewayRequestError("GATEWAY_ERROR", "业务工具返回未知错误，本次查询未完成。")

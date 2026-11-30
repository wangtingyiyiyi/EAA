from __future__ import annotations

import json

import httpx
import pytest

from app.contracts import Period
from app.gateway_client import GatewayClient, GatewayRequestError
from app.tools import evidence_projection


PERIOD = Period("2026-10-01T00:00:00+08:00", "2026-11-01T00:00:00+08:00")


def success_body(*, count: str = "369", amount: str = "2483540.00", aov: str | None = "6730.46") -> dict:
    return {
        "status": "ok", "tool": "get_sales_metrics",
        "context": {
            "analysisId": "11111111-1111-4111-8111-111111111111",
            "analysisAsOf": "2026-11-15T12:00:00.000Z",
            "datasetVersion": "m1.3-sales-data-v1", "metricDefinitionVersion": "m1.4-sales-metrics-v1",
            "calculationVersion": "m1.4-02-sales-tools-v1", "timezone": "Asia/Shanghai",
            "currency": "CNY", "metric": "paid_sales_amount", "scope": {}, "comparisonMode": "single",
            "comparisonBasis": None, "currentPeriod": {"start": "2026-09-30T16:00:00.000Z", "endExclusive": "2026-10-31T16:00:00.000Z"},
            "baselinePeriod": None, "baselineTruncated": False, "coverageStatus": "complete",
        },
        "current": {"salesAmount": amount, "orderCount": count, "averageOrderValue": aov},
        "baseline": None, "change": None,
        "matching": {"current": "no_matching_orders" if count == "0" else "has_orders", "baseline": None},
        "warnings": [],
    }


def test_gateway_client_uses_fixed_request_and_preserves_string_precision(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:9")
    seen = {}
    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers["authorization"]
        seen["json"] = json.loads(request.content)
        return httpx.Response(200, json=success_body())
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                       transport=httpx.MockTransport(handler)) as client:
        evidence = client.execute(PERIOD, "call_1")
        assert client.last_http_status == 200
        assert client.last_response["status"] == "ok"
        assert client.last_response["context"]["analysisAsOf"] == "2026-11-15T12:00:00.000Z"
    assert seen == {
        "url": "http://127.0.0.1:3001/internal/tools/get_sales_metrics",
        "auth": "Bearer " + "x" * 32,
        "json": {"scope": {}, "currentPeriod": PERIOD.as_wire()},
    }
    assert evidence.sales_amount == "2483540.00"
    assert evidence.order_count == "369"
    projection = evidence_projection(evidence)
    assert "analysisId" not in projection["context"]
    assert projection["current"]["averageOrderValue"] == "6730.46"


@pytest.mark.parametrize("status,body,code", [
    (401, {"status": "error", "code": "UNAUTHORIZED", "message": "Unauthorized."}, "UNAUTHORIZED"),
    (400, {"status": "error", "tool": "get_sales_metrics", "code": "COVERAGE_INSUFFICIENT", "message": "x", "analysisId": None, "retryable": False}, "COVERAGE_INSUFFICIENT"),
])
def test_gateway_errors_never_become_zero_sales(status: int, body: dict, code: str) -> None:
    transport = httpx.MockTransport(lambda _: httpx.Response(status, json=body))
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32, transport=transport) as client:
        with pytest.raises(GatewayRequestError) as caught:
            client.execute(PERIOD, "call_1")
    assert caught.value.code == code
    assert "0.00" not in caught.value.safe_message


@pytest.mark.parametrize("mutation", [
    lambda body: body.update(extra="x"),
    lambda body: body["current"].update(orderCount=369),
    lambda body: body["matching"].update(current="no_matching_orders"),
])
def test_invalid_success_dto_is_rejected(mutation) -> None:
    body = success_body()
    mutation(body)
    transport = httpx.MockTransport(lambda _: httpx.Response(200, json=body))
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32, transport=transport) as client:
        with pytest.raises(GatewayRequestError, match="契约"):
            client.execute(PERIOD, "call_1")


@pytest.mark.parametrize("status,code,retryable", [
    (400, "INVALID_ARGUMENT", False), (400, "INVALID_SCOPE", False),
    (400, "INCOMPARABLE_PERIODS", False), (400, "COVERAGE_INSUFFICIENT", False),
    (403, "FORBIDDEN", False), (503, "COVERAGE_UNKNOWN", False),
    (503, "RECONCILIATION_FAILED", False), (503, "DATA_SOURCE_UNAVAILABLE", True),
    (504, "QUERY_TIMEOUT", True),
])
def test_all_business_error_codes_are_strictly_mapped(status: int, code: str, retryable: bool) -> None:
    body = {"status": "error", "tool": "get_sales_metrics", "code": code,
            "message": "safe", "analysisId": None, "retryable": retryable}
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                       transport=httpx.MockTransport(lambda _: httpx.Response(status, json=body))) as client:
        with pytest.raises(GatewayRequestError) as caught:
            client.execute(PERIOD, "call_1")
    assert caught.value.code == code


@pytest.mark.parametrize("status,code", [
    (400, "INVALID_JSON"), (401, "UNAUTHORIZED"), (413, "PAYLOAD_TOO_LARGE"),
    (415, "UNSUPPORTED_MEDIA_TYPE"), (503, "SERVICE_UNAVAILABLE"), (504, "GATEWAY_TIMEOUT"),
])
def test_all_http_error_codes_are_strictly_mapped(status: int, code: str) -> None:
    body = {"status": "error", "code": code, "message": "safe"}
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                       transport=httpx.MockTransport(lambda _: httpx.Response(status, json=body))) as client:
        with pytest.raises(GatewayRequestError) as caught:
            client.execute(PERIOD, "call_1")
    assert caught.value.code == code


@pytest.mark.parametrize("status,raw", [
    (200, '{"status":"ok","status":"ok"}'),
    (200, '{"status":"ok","tool":"get_sales_metrics","context":{"analysisId":NaN}}'),
    (400, '{"status":"error","code":"INVALID_JSON","code":"INVALID_JSON","message":"x"}'),
    (503, '{"status":"error","tool":"get_sales_metrics","code":Infinity,"message":"x","analysisId":null,"retryable":false}'),
])
def test_success_and_both_error_shapes_reject_duplicate_or_nonfinite_json(status: int, raw: str) -> None:
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                       transport=httpx.MockTransport(lambda _: httpx.Response(status, text=raw))) as client:
        with pytest.raises(GatewayRequestError):
            client.execute(PERIOD, "call_1")


def test_redirect_non_json_and_transport_failure_are_safe() -> None:
    cases = [
        httpx.MockTransport(lambda _: httpx.Response(307, headers={"location": "http://example.com"})),
        httpx.MockTransport(lambda _: httpx.Response(503, text="not-json")),
        httpx.MockTransport(lambda request: (_ for _ in ()).throw(httpx.ConnectError("secret", request=request))),
    ]
    for transport in cases:
        with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                           transport=transport) as client:
            with pytest.raises(GatewayRequestError) as caught:
                client.execute(PERIOD, "call_1")
        assert "secret" not in caught.value.safe_message


def test_zero_order_and_zero_amount_positive_order_semantics() -> None:
    for body, expected in ((success_body(count="0", amount="0.00", aov=None), ("0", None)),
                           (success_body(count="2", amount="0.00", aov="0.00"), ("2", "0.00"))):
        with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                           transport=httpx.MockTransport(lambda _, value=body: httpx.Response(200, json=value))) as client:
            evidence = client.execute(PERIOD, "call_1")
        assert (evidence.order_count, evidence.average_order_value) == expected

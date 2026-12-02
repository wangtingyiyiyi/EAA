from copy import deepcopy
from dataclasses import replace
import json

import httpx
import pytest

from app.contracts import ContractError, RegionRankingIntent, ToolCall
from app.gateway_client import GatewayClient, GatewayRequestError
from app.ranking import build_ranking_evidence, render_ranking_answer, validate_ranking_answer
from app.tools import validate_tool_batch


def result():
    return {
        "status": "ok", "tool": "analyze_sales_by_dimension",
        "context": {
            "analysisId": "923d3b94-60bf-41eb-980d-9b1c7cb5fdbd",
            "analysisAsOf": "2026-11-15T20:00:00+08:00", "datasetVersion": "test",
            "metricDefinitionVersion": "test", "calculationVersion": "test",
            "timezone": "Asia/Shanghai", "currency": "CNY", "metric": "paid_sales_amount",
            "currentPeriod": {"start": "2026-10-31T16:00:00Z", "endExclusive": "2026-11-15T12:00:00Z"},
            "coverageStatus": "complete",
        },
        "salesAmount": "20.00", "regions": [
            {"regionId": "1", "regionName": "华东", "salesAmount": "0.00"},
            {"regionId": "2", "regionName": "华南", "salesAmount": "0.00"},
            {"regionId": "3", "regionName": "华北", "salesAmount": "10.00"},
            {"regionId": "4", "regionName": "华中", "salesAmount": "10.00"},
        ],
        "truncated": False, "remainingRegionCount": "0",
    }


def test_rank_intent_requires_opt_in_and_rejects_other_parameters():
    call = ToolCall("rank-1", "rank_regions", '{"periodIntent":{"kind":"current_month"}}')
    assert isinstance(validate_tool_batch((call,), allow_ranking=True)[1], RegionRankingIntent)
    with pytest.raises(ContractError):
        validate_tool_batch((call,), allow_comparison=True)
    for raw in ('{"periodIntent":{"kind":"previous_month"}}',
                '{"periodIntent":{"kind":"current_month"},"limit":1}',
                '{"periodIntent":{"kind":"current_month"},"periodIntent":{"kind":"current_month"}}'):
        with pytest.raises(ContractError):
            validate_tool_batch((replace(call, arguments=raw),), allow_ranking=True)


def test_strict_ranking_rejects_incomplete_or_inconsistent_evidence():
    data = result()
    evidence = build_ranking_evidence(data)
    assert [r["rank"] for r in evidence.regions] == ["1", "1", "2", "2"]
    assert "华东、华南" in render_ranking_answer(evidence)
    for mutate in (
        lambda v: v.update(truncated=True),
        lambda v: v.update(remainingRegionCount="1"),
        lambda v: v.update(salesAmount="25.00"),
        lambda v: v["regions"].reverse(),
        lambda v: v["regions"][1].update(regionId="1"),
        lambda v: v["context"].update(coverageStatus="unknown"),
        lambda v: v["context"]["currentPeriod"].update(start="2026-11-02T00:00:00+08:00"),
    ):
        invalid = deepcopy(data)
        mutate(invalid)
        with pytest.raises(ContractError):
            build_ranking_evidence(invalid)
    claim = {"analysisId": evidence.analysis_id, "lowestSalesAmount": "0.00", "lowestRegionCount": "2"}
    assert validate_ranking_answer(json.dumps(claim), evidence) == claim
    for bad in ({**claim, "lowestRegionCount": "1"}, {**claim, "lowestSalesAmount": "10.00"}):
        with pytest.raises(ContractError):
            validate_ranking_answer(json.dumps(bad), evidence)


def test_rank_gateway_uses_only_fixed_route_and_preserves_tool_error():
    def mock(request):
        assert request.url.path == "/internal/tools/rank_regions"
        assert json.loads(request.content) == {"periodIntent": {"kind": "current_month"}}
        return httpx.Response(503, json={
            "status": "error", "tool": "analyze_sales_by_dimension", "code": "RECONCILIATION_FAILED",
            "analysisId": None, "retryable": False, "message": "incomplete",
        })

    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="unused",
                       transport=httpx.MockTransport(mock)) as client:
        with pytest.raises(GatewayRequestError) as rejected:
            client.execute(RegionRankingIntent(), "rank-1")
        assert rejected.value.code == "RECONCILIATION_FAILED"
        assert client.last_http_status == 503

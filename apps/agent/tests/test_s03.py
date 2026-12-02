from copy import deepcopy
from dataclasses import replace
import json
from types import SimpleNamespace

import httpx
import pytest

from app.analysis import run_analysis
from app.budget import BudgetLedger, WEB_V1_DAILY_ALLOCATION, WEB_V1_DAILY_POLICY, WEB_V1_DEMO_ALLOCATION, initial_ledger, validate_ledger
from app.config import load_config
from app.contracts import ContractError, RegionRankingIntent, ToolCall
from app.gateway_client import GatewayClient, GatewayRequestError
from app.llm_client import DeepSeekClient
from app.ranking import build_ranking_evidence, render_ranking_answer, validate_ranking_answer
from app.runtime import production_worker
from app.tools import validate_tool_batch
from tests.web_demo import MockCompletions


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


@pytest.mark.parametrize(("allocation","flag","enabled"), [
    (WEB_V1_DAILY_ALLOCATION, None, True),
    (WEB_V1_DAILY_ALLOCATION, "0", False),
    (WEB_V1_DEMO_ALLOCATION, "1", False),
])
def test_production_web_worker_enables_ranking_only_for_daily_mode(trusted_env, monkeypatch, allocation, flag, enabled):
    for key, value in {**trusted_env, "AGENT_ALLOCATION_ID": allocation}.items():
        monkeypatch.setenv(key, value)
    monkeypatch.delenv("ANALYSIS_S03", raising=False)
    if flag is not None:
        monkeypatch.setenv("ANALYSIS_S03", flag)
    gateway_calls = []

    def model(**kwargs):
        assert kwargs["allow_ranking"] is enabled
        completions = MockCompletions("run_test", True, enabled, kwargs["allow_decline"])
        sdk = SimpleNamespace(chat=SimpleNamespace(completions=completions))
        return DeepSeekClient(client=sdk, **kwargs)

    def gateway(request):
        gateway_calls.append(request.url.path)
        assert json.loads(request.content) == {"periodIntent": {"kind": "current_month"}}
        return httpx.Response(200, json=result())

    monkeypatch.setattr("app.llm_client.DeepSeekClient", model)
    monkeypatch.setattr("app.gateway_client.GatewayClient", lambda **kwargs: GatewayClient(
        transport=httpx.MockTransport(gateway), **kwargs))
    monkeypatch.setattr("app.supervisor.WorkerAdmission", lambda *_: None)
    value = production_worker(None, "run_test", {"entrypoint":"web", "question":"本月哪个区域销售额最低？"})
    if enabled:
        assert value["status"] == "completed" and "华东、华南" in value["answer"]
        assert gateway_calls == ["/internal/tools/rank_regions"]
    else:
        assert value["error"]["code"] == "UNSUPPORTED_QUERY"
        assert gateway_calls == []


def test_daily_s03_uses_existing_two_model_one_tool_budget(trusted_env, monkeypatch):
    trusted_env["AGENT_ALLOCATION_ID"] = WEB_V1_DAILY_ALLOCATION
    config = load_config(trusted_env)
    assert config.enable_region_ranking
    BudgetLedger.initialize_for_test(config.ledger_path, config.lock_path, config.authorization_id)
    limits = {"model": 6, "tool": 3}
    data = initial_ledger(config.authorization_id)
    data.update(policyVersion=WEB_V1_DAILY_POLICY, approvalId="OFFLINE-FIXTURE", totalLimits=limits,
                experimentAllocations={WEB_V1_DAILY_ALLOCATION: {"limits": limits}})
    config.ledger_path.write_text(json.dumps(validate_ledger(data, config.authorization_id)))
    monkeypatch.setenv("EAA_WEB_FIXTURE_V1", "1")
    monkeypatch.setenv("EAA_WEB_FIXTURE_RANKING", json.dumps(result()))
    status, value = run_analysis("本月哪个区域销售额最低？", config, worker_entry="tests.web_demo:worker")
    assert status == 200 and value["mode"] == "mock"
    assert value["result"]["ranking"]["regions"][0]["rank"] == "1"
    ledger = BudgetLedger(config.ledger_path, config.lock_path, config.authorization_id)
    summary = ledger.summary(WEB_V1_DAILY_ALLOCATION)
    assert summary["available"] == {"model": 4, "tool": 2}
    attempts = ledger.read()["consumedAttempts"]
    assert [row["kind"] for row in attempts] == ["model","tool","model"]
    assert all(row["runId"] == value["runId"] and row["outcome"] == "succeeded" for row in attempts)

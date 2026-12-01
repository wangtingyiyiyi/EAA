from __future__ import annotations

import json
import time

import pytest

from app.analysis import run_analysis, run_configured_analysis
from app.budget import (
    BudgetError, BudgetLedger, CLAIM_FIELDS, QA_EV18_ALLOCATION, QA_EV18_APPROVAL_ID,
    RERUN_ALLOCATION, RERUN_APPROVAL_ID, WEB_ACCEPTANCE_ALLOCATION, WEB_ACCEPTANCE_APPROVAL_ID,
    WEB_ACCEPTANCE_CASE, WEB_ACCEPTANCE_QUESTION, WEB_S01_B_ALLOCATION, WEB_S01_B_CASE,
    WEB_S01_B_QUESTION, WEB_USER_ACCEPTANCE_ALLOCATION, WEB_USER_ACCEPTANCE_APPROVAL_ID,
    initial_ledger_v3_for_test, upgrade_v3_for_web_acceptance, upgrade_v4_for_user_acceptance,
    upgrade_v5_for_s01_b_acceptance, validate_ledger,
)
from app.cli import main
from app.config import load_config
from app.contracts import ContractError, ToolCall
from app.tools import MonthIntent, build_sales_evidence, validate_tool_batch
from tests.test_tool_execution import success_body


def test_s01_b_model_cannot_set_reference_or_scope() -> None:
    for args in (
        '{"periodIntent":{"kind":"current_month","analysisAsOf":"2026-12-01"}}',
        '{"periodIntent":{"kind":"previous_month"},"scope":{}}',
        '{"periodIntent":{"kind":"previous_month","kind":"current_month"}}',
        '{"periodIntent":{"kind":"explicit_month","year":2026,"month":true}}',
        '{"periodIntent":{"kind":"explicit_month","year":2026,"month":13}}',
        '{"periodIntent":{"kind":"current_month","month":11}}',
    ):
        with pytest.raises(ContractError):
            validate_tool_batch((ToolCall("call_1", "get_sales_metrics", args),), relative_months=True)
    call = ToolCall("call_1", "get_sales_metrics", '{"periodIntent":{"kind":"current_month"}}')
    assert validate_tool_batch((call,), relative_months=True)[1] == MonthIntent("current_month")
    with pytest.raises(ContractError):
        validate_tool_batch((call,))


def test_s01_b_rejects_gateway_evidence_with_wrong_resolved_window() -> None:
    body = success_body()
    body["context"]["currentPeriod"] = {
        "start": "2026-11-01T00:00:00+08:00", "endExclusive": "2026-11-15T12:00:00Z",
    }
    raw = json.dumps(body)
    evidence = build_sales_evidence(raw, 200, MonthIntent("current_month"), "call_1")
    assert evidence.current_period.start == "2026-11-01T00:00:00+08:00"
    with pytest.raises(ContractError):
        build_sales_evidence(raw, 200, MonthIntent("previous_month"), "call_1")
    body["context"]["currentPeriod"]["endExclusive"] = "2026-11-15T19:59:59+08:00"
    with pytest.raises(ContractError):
        build_sales_evidence(json.dumps(body), 200, MonthIntent("current_month"), "call_1")


def _history_v5(identity: str) -> dict:
    v3 = initial_ledger_v3_for_test(identity)
    v3["revision"] = 39
    v4 = upgrade_v3_for_web_acceptance(v3, identity)
    approvals = {
        RERUN_ALLOCATION: (RERUN_APPROVAL_ID, "EVAL-S01-A-001"),
        QA_EV18_ALLOCATION: (QA_EV18_APPROVAL_ID, "EVAL-S01-A-001"),
        WEB_ACCEPTANCE_ALLOCATION: (WEB_ACCEPTANCE_APPROVAL_ID, WEB_ACCEPTANCE_CASE),
        WEB_USER_ACCEPTANCE_ALLOCATION: (WEB_USER_ACCEPTANCE_APPROVAL_ID, WEB_ACCEPTANCE_CASE),
    }

    def populate(doc, name, allocation):
        run_id = f"historical-{name}"
        if name in approvals:
            approval, case = approvals[name]
            doc[CLAIM_FIELDS[name]].append({"runId": run_id, "caseId": case, "status": "claimed", "approvalId": approval})
        for kind, units in allocation["limits"].items():
            for index in range(units):
                fields = {"runId": run_id, "allocationId": name, "kind": kind}
                if (name, kind, index) == ("engineer_e2e", "model", 1):
                    doc["reservations"].append({**fields, "reservationId": "historical-active", "createdAt": "earlier"})
                elif (name, kind, index) == ("repair_reserve", "model", 1):
                    doc["uncertainReservations"].append({
                        **fields, "reservationId": "historical-uncertain", "createdAt": "earlier", "reason": "earlier",
                    })
                else:
                    doc["consumedAttempts"].append({**fields, "attemptId": f"{run_id}:{kind}:{index}",
                                                    "startedAt": "earlier", "outcome": "succeeded"})

    for name, allocation in v4["experimentAllocations"].items():
        populate(v4, name, allocation)
    v4["revision"] = 48
    v5 = upgrade_v4_for_user_acceptance(v4, identity)
    populate(v5, WEB_USER_ACCEPTANCE_ALLOCATION, v5["experimentAllocations"][WEB_USER_ACCEPTANCE_ALLOCATION])
    v5["revision"] = 57
    return validate_ledger(v5, identity)


def test_s01_b_budget_is_web_only_once_and_preserves_v5_history(trusted_env, capsys):
    trusted_env["AGENT_ALLOCATION_ID"] = WEB_S01_B_ALLOCATION
    config = load_config(trusted_env)
    legacy = _history_v5(config.authorization_id)
    BudgetLedger.initialize_for_test(config.ledger_path, config.lock_path, config.authorization_id)
    ledger = BudgetLedger(config.ledger_path, config.lock_path, config.authorization_id)
    config.ledger_path.write_text(json.dumps(legacy))
    assert run_configured_analysis(WEB_S01_B_QUESTION, trusted_env)[1]["error"]["code"] == "BUDGET_LEDGER_INVALID"
    no_trace = not config.trace_dir.exists()
    assert no_trace
    upgraded = upgrade_v5_for_s01_b_acceptance(legacy, config.authorization_id)
    assert upgraded["revision"] == 58
    assert upgraded["totalLimits"] == {"model": 18, "tool": 8}
    historical_keys = {"reservations", "consumedAttempts", "uncertainReservations", *CLAIM_FIELDS.values()}
    for key in historical_keys & legacy.keys():
        assert upgraded[key] == legacy[key]
    assert all(upgraded["experimentAllocations"][key] == value for key, value in legacy["experimentAllocations"].items())
    with pytest.raises(BudgetError):
        upgrade_v5_for_s01_b_acceptance(upgraded, config.authorization_id)
    config.ledger_path.write_text(json.dumps(upgraded))
    assert main(["run", WEB_S01_B_QUESTION, "--format", "json"], trusted_env) == 4
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "PHASE_DENIED"
    assert run_configured_analysis(WEB_ACCEPTANCE_QUESTION, trusted_env)[0] == 403
    assert ledger.read() == upgraded
    status, result = run_analysis(WEB_S01_B_QUESTION, config, worker_entry="tests.web_demo:worker")
    assert status == 200 and result["mode"] == "mock"
    assert result["result"]["salesAmount"] == "1557228.00"
    run = result["runId"]
    end = ledger.read()
    assert end["revision"] == 66
    assert end[CLAIM_FIELDS[WEB_S01_B_ALLOCATION]][0]["caseId"] == WEB_S01_B_CASE
    assert end[CLAIM_FIELDS[WEB_S01_B_ALLOCATION]][0]["runId"] == run
    assert end["consumedAttempts"][:-3] == legacy["consumedAttempts"]
    assert [(entry["kind"], entry["runId"]) for entry in end["consumedAttempts"][-3:]] == [
        ("model", run), ("tool", run), ("model", run),
    ]
    trace = config.trace_dir / f"{run}.jsonl"
    events = [json.loads(line) for line in trace.read_text().splitlines()]
    assert events[0]["data"]["caseId"] == WEB_S01_B_CASE and events[-1]["event"] == "run.completed"
    assert ledger.summary(WEB_S01_B_ALLOCATION)["available"] == {"model": 0, "tool": 0}
    assert run_configured_analysis(WEB_S01_B_QUESTION, trusted_env)[0] == 429
    with pytest.raises(BudgetError):
        ledger.authorize_web_acceptance(run_id="second-run", question=WEB_S01_B_QUESTION,
                                        allocation_id=WEB_S01_B_ALLOCATION, deadline=time.monotonic() + 2)
    assert ledger.read() == end
    assert list(config.trace_dir.iterdir()) == [trace]

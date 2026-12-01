from dataclasses import replace
from pathlib import Path

import json
import time

import pytest

from app.analysis import run_analysis, run_configured_analysis
from app.budget import (BudgetError, BudgetLedger, WEB_ACCEPTANCE_ALLOCATION, WEB_ACCEPTANCE_CASE,
                        WEB_ACCEPTANCE_QUESTION, WEB_USER_ACCEPTANCE_ALLOCATION, initial_ledger_v3_for_test,
                        upgrade_v3_for_web_acceptance, upgrade_v4_for_user_acceptance)
from app.cli import main
from app.config import load_config


def test_web_budget_migrates_old_records_and_cannot_be_reused(trusted_env, capsys):
    trusted_env["AGENT_ALLOCATION_ID"] = WEB_ACCEPTANCE_ALLOCATION
    config = load_config(trusted_env)
    path = Path(config.ledger_path)
    BudgetLedger.initialize_for_test(path, config.lock_path, config.authorization_id)
    old = initial_ledger_v3_for_test(config.authorization_id)
    old["revision"] = 39
    old["consumedAttempts"] = [{
        "attemptId": "older-attempt", "runId": "older-run", "allocationId": "hello_llm",
        "kind": "model", "startedAt": "earlier", "outcome": "succeeded",
    }]
    upgraded = upgrade_v3_for_web_acceptance(old, config.authorization_id)
    assert upgraded["totalLimits"] == {"model": 14, "tool": 6}
    assert upgraded["revision"] == 40
    assert upgraded["consumedAttempts"] == old["consumedAttempts"]
    assert all(upgraded["experimentAllocations"][key] == value for key, value in old["experimentAllocations"].items())
    path.write_text(json.dumps(upgraded))
    ledger = BudgetLedger(path, config.lock_path, config.authorization_id)
    assert main(["run", WEB_ACCEPTANCE_QUESTION, "--format", "json"], trusted_env) == 4
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "PHASE_DENIED"
    assert not config.trace_dir.exists()
    assert run_configured_analysis("其他问题", trusted_env)[0] == 403
    with pytest.raises(BudgetError):
        ledger.consume(attempt_id="unclaimed", run_id="unclaimed", allocation_id=WEB_ACCEPTANCE_ALLOCATION,
                       kind="model", started_at="now", deadline=time.monotonic() + 2)
    status, response = run_analysis(WEB_ACCEPTANCE_QUESTION, config,
                                    worker_entry="tests.test_control:spawn_production_mock_run")
    assert status == 200
    assert response["mode"] == "mock"
    assert response["result"]["salesAmount"] == "2483540.00"
    end = ledger.read()
    assert end["revision"] == 48
    run_id = response["runId"]
    assert end["webSingleUseAuthorizations"][0]["runId"] == run_id
    assert end["webSingleUseAuthorizations"][0]["caseId"] == WEB_ACCEPTANCE_CASE
    assert [attempt["kind"] for attempt in end["consumedAttempts"] if attempt["runId"] == run_id] == [
        "model", "tool", "model",
    ]
    assert run_analysis(WEB_ACCEPTANCE_QUESTION, config)[0] == 429
    with pytest.raises(BudgetError):
        ledger.authorize_web_acceptance(run_id="second-run", question=WEB_ACCEPTANCE_QUESTION,
                                        deadline=time.monotonic() + 2)
    assert ledger.read() == end
    assert [trace.name for trace in config.trace_dir.iterdir()] == [f"{run_id}.jsonl"]

    v5 = upgrade_v4_for_user_acceptance(end, config.authorization_id)
    assert v5["revision"] == 49 and v5["totalLimits"] == {"model": 16, "tool": 7}
    assert v5["webSingleUseAuthorizations"] == end["webSingleUseAuthorizations"]
    assert v5["consumedAttempts"] == end["consumedAttempts"]
    assert all(v5["experimentAllocations"][key] == value for key, value in end["experimentAllocations"].items())
    with pytest.raises(BudgetError):
        upgrade_v4_for_user_acceptance(v5, config.authorization_id)
    path.write_text(json.dumps(v5))
    user_config = replace(config, allocation_id=WEB_USER_ACCEPTANCE_ALLOCATION)
    assert run_analysis(WEB_ACCEPTANCE_QUESTION, config)[0] == 429
    user_env = {**trusted_env, "AGENT_ALLOCATION_ID": WEB_USER_ACCEPTANCE_ALLOCATION}
    assert run_configured_analysis("其他问题", user_env)[0] == 403
    assert main(["run", WEB_ACCEPTANCE_QUESTION, "--format", "json"], user_env) == 4
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "PHASE_DENIED"
    assert ledger.read() == v5
    status, response = run_analysis(WEB_ACCEPTANCE_QUESTION, user_config,
                                    worker_entry="tests.test_control:spawn_production_mock_run")
    assert status == 200
    user_run = response["runId"]
    assert user_run != run_id
    final = ledger.read()
    assert final["revision"] == 57
    assert final["webSingleUseAuthorizations"] == end["webSingleUseAuthorizations"]
    assert final["webUserSingleUseAuthorizations"][0]["runId"] == user_run
    assert final["consumedAttempts"][:len(end["consumedAttempts"])] == end["consumedAttempts"]
    assert [(item["kind"], item["runId"]) for item in final["consumedAttempts"][len(end["consumedAttempts"]):]] == [
        ("model", user_run), ("tool", user_run), ("model", user_run),
    ]
    assert run_analysis(WEB_ACCEPTANCE_QUESTION, user_config)[0] == 429
    assert ledger.read() == final
    assert {trace.name for trace in config.trace_dir.iterdir()} == {f"{run_id}.jsonl", f"{user_run}.jsonl"}

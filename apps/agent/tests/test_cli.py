from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.budget import BudgetLedger
from app.cli import exit_code_for_result, main, parser
from app.contracts import RunError, RunResult, RunStatus
from app.supervisor import SupervisedOutcome


def test_parser_has_exactly_five_commands_and_rejects_unknown_security_flags() -> None:
    assert set(parser()._subparsers._group_actions[0].choices) == {
        "doctor", "hello-llm", "hello-tool-calling", "run", "budget"}
    with pytest.raises(SystemExit) as caught:
        parser().parse_args(["run", "question", "--ignore-budget"])
    assert caught.value.code == 2


def test_doctor_and_budget_are_local_read_only(trusted_env, capsys, monkeypatch) -> None:
    path = Path(trusted_env["AGENT_BUDGET_LEDGER_PATH"])
    BudgetLedger.initialize_for_test(path, Path(trusted_env["AGENT_BUDGET_LOCK_PATH"]),
                                     trusted_env["AGENT_AUTHORIZATION_ID"])
    monkeypatch.setattr("app.cli._dependency_status", lambda: {name: "ok" for name in ("httpx", "pydantic", "fastapi", "uvicorn", "pytest", "openai")})
    assert main(["doctor", "--format", "json"], trusted_env) == 0
    doctor = json.loads(capsys.readouterr().out)
    assert doctor["connectivity"] == "NOT CHECKED"
    assert main(["budget", "--format", "json"], trusted_env) == 0
    budget = json.loads(capsys.readouterr().out)
    assert budget["revision"] == 0
    assert path.exists()


def test_json_stdout_and_trace_stderr_are_separate(trusted_env, capsys, monkeypatch) -> None:
    BudgetLedger.initialize_for_test(Path(trusted_env["AGENT_BUDGET_LEDGER_PATH"]),
        Path(trusted_env["AGENT_BUDGET_LOCK_PATH"]), trusted_env["AGENT_AUTHORIZATION_ID"])
    monkeypatch.setattr("app.cli._dependency_status", lambda: {name: "ok" for name in ("httpx", "pydantic", "fastapi", "uvicorn", "pytest", "openai")})
    assert main(["doctor", "--format", "json", "--trace"], trusted_env) == 0
    captured = capsys.readouterr()
    assert json.loads(captured.out)["status"] == "ok"
    assert "connectivity NOT CHECKED" in captured.err


def test_doctor_reports_missing_sdk_as_failed_precondition(trusted_env, capsys, monkeypatch) -> None:
    BudgetLedger.initialize_for_test(Path(trusted_env["AGENT_BUDGET_LEDGER_PATH"]),
        Path(trusted_env["AGENT_BUDGET_LOCK_PATH"]), trusted_env["AGENT_AUTHORIZATION_ID"])
    monkeypatch.setattr("app.cli._dependency_status", lambda: {"openai": "missing", "httpx": "ok"})
    assert main(["doctor", "--format", "json"], trusted_env) == 3
    value = json.loads(capsys.readouterr().out)
    assert value["status"] == "failed" and value["dependencies"]["openai"] == "missing"


def test_run_result_exit_mapping_is_complete() -> None:
    common = dict(run_id="r", answer=None, error=RunError("safe", "x", "safe"),
                  model_attempts=0, tool_attempts=0, duration_ms=0, analysis_id=None)
    assert exit_code_for_result(RunResult(status=RunStatus.COMPLETED, **{**common, "answer": "ok", "error": None})) == 0
    assert exit_code_for_result(RunResult(status=RunStatus.FAILED, **common)) == 1
    assert exit_code_for_result(RunResult(status=RunStatus.TIMED_OUT, **common)) == 5


def test_cli_maps_user_interrupt_to_exit_130(trusted_env, monkeypatch, capsys) -> None:
    BudgetLedger.initialize_for_test(Path(trusted_env["AGENT_BUDGET_LEDGER_PATH"]),
        Path(trusted_env["AGENT_BUDGET_LOCK_PATH"]), trusted_env["AGENT_AUTHORIZATION_ID"])
    monkeypatch.setattr("app.cli._run_controlled", lambda *args: (_ for _ in ()).throw(KeyboardInterrupt()))
    assert main(["run", "question", "--format", "json"], trusted_env) == 130
    assert "中断" in capsys.readouterr().err


def test_paid_command_is_wired_to_supervisor_and_does_not_leak_configuration(trusted_env, capsys, monkeypatch) -> None:
    path = Path(trusted_env["AGENT_BUDGET_LEDGER_PATH"])
    BudgetLedger.initialize_for_test(path, Path(trusted_env["AGENT_BUDGET_LOCK_PATH"]),
                                     trusted_env["AGENT_AUTHORIZATION_ID"])
    seen = {}
    def fake_execute(self, entry, payload, **kwargs):
        seen.update(entry=entry, payload=payload, allocation_id=kwargs["allocation_id"])
        return SupervisedOutcome(kwargs["run_id"], {"status": "completed", "answer": "safe"}, None, 1, 0)
    monkeypatch.setattr("app.execution.Supervisor.execute_controlled", fake_execute)
    assert main(["run", "2026年10月的销售额是多少，有多少订单？", "--format", "json"], trusted_env) == 0
    output = capsys.readouterr().out
    assert trusted_env["DEEPSEEK_API_KEY"] not in output
    assert json.loads(output)["status"] == "completed"
    assert seen["entry"] == "app.runtime:production_worker"
    assert seen["payload"]["phases"] == ["model", "tool", "model"]


@pytest.mark.parametrize("command,argv", [
    ("hello-llm", ["hello-llm"]),
    ("hello-tool-calling", ["hello-tool-calling", "question"]),
    ("run", ["run", "question"]),
])
def test_all_paid_commands_cross_the_same_control_boundary(command, argv, trusted_env, capsys, monkeypatch) -> None:
    BudgetLedger.initialize_for_test(Path(trusted_env["AGENT_BUDGET_LEDGER_PATH"]),
        Path(trusted_env["AGENT_BUDGET_LOCK_PATH"]), trusted_env["AGENT_AUTHORIZATION_ID"])
    seen = []
    def fake_execute(self, entry, payload, **kwargs):
        seen.append((entry, payload["command"], payload["phases"]))
        return SupervisedOutcome(kwargs["run_id"], {"status": "completed"}, None, 1, 0)
    monkeypatch.setattr("app.execution.Supervisor.execute_controlled", fake_execute)
    assert main([*argv, "--format", "json"], trusted_env) == 0
    assert json.loads(capsys.readouterr().out)["status"] == "completed"
    assert seen[0][0] == "app.runtime:production_worker"
    assert seen[0][1] == command

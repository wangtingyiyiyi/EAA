import json
import multiprocessing
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import pytest

from app.budget import (BudgetLedger, WEB_V1_DAILY_ALLOCATION, WEB_V1_DAILY_POLICY,
                        initial_ledger, validate_ledger)
from app.live_execution import LiveExecution
from app.observability import TraceWriter
from app.supervisor import Supervisor, WorkerAdmission


def stopped_worker(connection, run_id, payload):
    admission = WorkerAdmission(connection, run_id)
    marker = Path(payload["marker"])

    def wait_at(phase):
        if payload["hold"] == phase:
            marker.with_name("waiting").touch()
            time.sleep(10)

    wait_at("queued")
    for kind in ("model", "tool"):
        attempt = f"{run_id}:{kind}"
        admission.request(kind, attempt)
        event = "model.request.started" if kind == "model" else "tool.execution.started"
        connection.send({"type": "event", "runId": run_id, "event": event, "phase": kind, "data": {
            "attemptId": attempt, **({"round": 1} if kind == "model" else {"route": "/internal/tools/get_sales_metrics"}),
        }})
        with marker.open("a") as calls:
            calls.write(kind + "\n")
        wait_at(kind)
        admission.complete(kind, attempt)
    time.sleep(10)


class PausedTrace(TraceWriter):
    def __init__(self, directory, run_id, pause_on):
        super().__init__(directory, run_id)
        self.paused = Event()
        self.release = Event()
        self.pause_on = pause_on

    def write(self, event, phase, data):
        sequence = super().write(event, phase, data)
        if event == self.pause_on and not self.paused.is_set():
            self.paused.set()
            assert self.release.wait(0.75)
        return sequence


@pytest.fixture
def runtime(tmp_path):
    path, lock = tmp_path / "budget.json", tmp_path / "budget.lock"
    BudgetLedger.initialize_for_test(path, lock, "mock")
    doc = initial_ledger("mock")
    limits = {"model": 3, "tool": 2}
    doc.update(policyVersion=WEB_V1_DAILY_POLICY, approvalId="offline", totalLimits=limits,
               experimentAllocations={WEB_V1_DAILY_ALLOCATION: {"limits": limits}})
    path.write_text(json.dumps(validate_ledger(doc, "mock")))
    return tmp_path, BudgetLedger(path, lock, "mock"), LiveExecution()


def execute(ledger, control, trace, entry, **payload):
    return Supervisor(run_timeout=5).execute_controlled(
        entry, {"phases": ["model", "tool", "model"], "command": "run", "entrypoint": "web", **payload},
        ledger=ledger, trace=trace, allocation_id=WEB_V1_DAILY_ALLOCATION, run_id=control.run_id, execution=control,
    )


def wait_until(test):
    limit = time.monotonic() + 3
    while not test():
        assert time.monotonic() < limit
        time.sleep(0.005)


def evidence(trace):
    return [json.loads(line)["event"] for line in trace.path.read_text().splitlines()]


@pytest.mark.parametrize("hold, consumed", [
    ("queued", []), ("model", ["model"]), ("tool", ["model", "tool"]),
])
def test_stops_real_local_worker_and_preserves_only_consumed_units(runtime, hold, consumed):
    path, ledger, control = runtime
    marker = path / "calls"
    trace = TraceWriter(path / "traces", control.run_id)
    with ThreadPoolExecutor() as pool:
        future = pool.submit(execute, ledger, control, trace, "tests.test_live_execution:stopped_worker",
                             hold=hold, marker=str(marker))
        wait_until(lambda: (path / "waiting").is_file())
        assert control.request_stop() and control.request_stop()
        outcome = future.result(timeout=2)
    trace.close()
    doc = ledger.read()
    assert outcome.error_code == "ANALYSIS_CANCELLED" and outcome.result is None
    assert outcome.cleanup_ms < 1000
    assert not multiprocessing.active_children()
    assert [a["kind"] for a in doc["consumedAttempts"]] == consumed
    assert (marker.read_text().splitlines() if marker.exists() else []) == consumed
    assert not doc["reservations"] and not doc["uncertainReservations"]
    if consumed:
        assert doc["consumedAttempts"][-1]["outcome"] == "unknown"
    assert evidence(trace)[-1] == "run.cancelled"
    assert "run.completed" not in evidence(trace)


def test_stops_after_durable_charge_and_before_grant(runtime):
    path, ledger, control = runtime
    marker = path / "calls"
    trace = PausedTrace(path / "traces", control.run_id, "budget.consumed")
    with ThreadPoolExecutor() as pool:
        future = pool.submit(execute, ledger, control, trace, "tests.test_live_execution:stopped_worker",
                             hold="model", marker=str(marker))
        assert trace.paused.wait(3)
        assert control.request_stop()
        trace.release.set()
        assert future.result(timeout=2).error_code == "ANALYSIS_CANCELLED"
    trace.close()
    assert not marker.exists()
    assert [a["kind"] for a in ledger.read()["consumedAttempts"]] == ["model"]
    assert "phase.admitted" not in evidence(trace)
    assert evidence(trace)[-1] == "run.cancelled"


def test_releases_reserved_tool_and_model_before_either_was_consumed(runtime):
    path, ledger, control = runtime
    trace = PausedTrace(path / "traces", control.run_id, "budget.reserved")
    marker = path / "calls"
    with ThreadPoolExecutor() as pool:
        future = pool.submit(execute, ledger, control, trace, "tests.test_live_execution:stopped_worker",
                             hold="tool", marker=str(marker))
        assert trace.paused.wait(3)
        assert len(ledger.read()["reservations"]) == 2
        assert control.request_stop()
        trace.release.set()
        assert future.result(timeout=2).error_code == "ANALYSIS_CANCELLED"
    trace.close()
    assert marker.read_text().splitlines() == ["model"]
    doc = ledger.read()
    assert [attempt["kind"] for attempt in doc["consumedAttempts"]] == ["model"]
    assert not doc["reservations"] and not doc["uncertainReservations"]
    assert evidence(trace).count("budget.released") == 2


@pytest.mark.parametrize("boundary, cancelled", [("answer.validation.completed", True), ("run.completed", False)])
def test_stop_and_completion_have_one_winner(runtime, boundary, cancelled):
    path, ledger, control = runtime
    trace = PausedTrace(path / "traces", control.run_id, boundary)
    with ThreadPoolExecutor() as pool:
        future = pool.submit(execute, ledger, control, trace, "tests.test_control:spawn_production_mock_run",
                             answerValidation=True)
        assert trace.paused.wait(3)
        assert control.request_stop() is cancelled
        trace.release.set()
        outcome = future.result(timeout=2)
    trace.close()
    assert outcome.error_code == ("ANALYSIS_CANCELLED" if cancelled else None)
    terminal = [e for e in evidence(trace) if e in ("run.completed", "run.cancelled")]
    assert terminal == ["run.cancelled" if cancelled else "run.completed"]
    assert [a["kind"] for a in ledger.read()["consumedAttempts"]] == ["model", "tool", "model"]


def test_stop_during_unresolved_ledger_control_fails_closed(runtime, monkeypatch):
    path, ledger, control = runtime
    entered, release, finished = Event(), Event(), Event()
    consumed = ledger.consume

    def stalled_consume(**kwargs):
        entered.set()
        release.wait(3)
        try:
            return consumed(**kwargs)
        finally:
            finished.set()

    monkeypatch.setattr(ledger, "consume", stalled_consume)
    trace = TraceWriter(path / "traces", control.run_id)
    marker = path / "calls"
    try:
        with ThreadPoolExecutor() as pool:
            future = pool.submit(execute, ledger, control, trace, "tests.test_live_execution:stopped_worker",
                                 hold="model", marker=str(marker))
            assert entered.wait(3)
            assert control.request_stop()
            outcome = future.result(timeout=2)
        assert outcome.error_code == "CONTROL_FAILED" and control.blocked
        assert not marker.exists()
        assert "phase.admitted" not in evidence(trace)
        assert "run.cancelled" not in evidence(trace)
    finally:
        release.set()
        assert finished.wait(2)
        trace.close()
    assert [attempt["kind"] for attempt in ledger.read()["consumedAttempts"]] == ["model"]

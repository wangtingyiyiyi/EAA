from __future__ import annotations

import fcntl
import json
import multiprocessing
import os
import socket
import time
from pathlib import Path

import pytest

from app.budget import BudgetError, BudgetLedger
from app.observability import TraceError, TraceWriter
from app.supervisor import ControlTimeout, Supervisor, WorkerAdmission


def spawn_success(connection, run_id: str, payload: dict) -> dict:
    admission = WorkerAdmission(connection, run_id)
    admission.request("model", "attempt-1")
    return {"value": payload["value"]}


def spawn_block(_connection, _run_id: str, payload: dict) -> None:
    time.sleep(payload["seconds"])


def spawn_late_result(_connection, _run_id: str, payload: dict) -> dict:
    time.sleep(payload["seconds"])
    return {"status": "completed", "answer": "late"}


def spawn_network_probe(connection, run_id: str, _payload: dict) -> dict:
    admission = WorkerAdmission(connection, run_id)
    admission.request("model", "network-probe")
    try:
        socket.create_connection(("127.0.0.1", 3001), timeout=0.01)
    except Exception as error:
        admission.complete("model", "network-probe")
        return {"status": "blocked", "error_type": type(error).__name__}
    admission.complete("model", "network-probe")
    return {"status": "unexpectedly-connected"}


def spawn_wrong_phase(connection, run_id: str, _payload: dict) -> None:
    WorkerAdmission(connection, run_id).request("tool", "attempt-wrong")


def spawn_crash(_connection, _run_id: str, _payload: dict) -> None:
    os._exit(17)


def spawn_controlled_success(connection, run_id: str, _payload: dict) -> dict:
    admission = WorkerAdmission(connection, run_id)
    for phase, attempt in (("model", "m1"), ("tool", "t1"), ("model", "m2")):
        admission.request(phase, attempt)
        admission.complete(phase, attempt)
    connection.send({"type": "event", "runId": run_id, "phase": "finished",
                     "event": "answer.validation.completed", "data": {
                         "attemptId": "m2", "checks": {"period": True}, "answer": "safe"}})
    return {"status": "completed", "answer": "safe", "toolCallId": "call-1"}


def spawn_native_runtime(connection, run_id: str, _payload: dict) -> dict:
    from app.runtime import NativeRuntime
    from tests.test_runtime import EVIDENCE, FakeModel

    class Adapter:
        def execute(self, _period, tool_call_id):
            return EVIDENCE.__class__(**{**EVIDENCE.__dict__, "tool_call_id": tool_call_id})

    runtime = NativeRuntime(model=FakeModel(), adapter=Adapter(), admission=WorkerAdmission(connection, run_id))
    return runtime.run("2026年10月的销售额是多少，有多少订单？", run_id).as_dict()


def consume_last(path: str, lock: str, queue) -> None:
    ledger = BudgetLedger(Path(path), Path(lock), "auth", lock_timeout=1)
    try:
        ledger.consume(attempt_id=f"attempt-{os.getpid()}", run_id=f"run-{os.getpid()}",
                       allocation_id="hello_llm", kind="model", started_at="now",
                       deadline=time.monotonic() + 2)
        queue.put("consumed")
    except BudgetError:
        queue.put("denied")


def test_ledger_revision_outcome_and_uncertain_are_conservative(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(path, lock, "auth")
    ledger = BudgetLedger(path, lock, "auth")
    deadline = time.monotonic() + 2
    assert ledger.read()["revision"] == 0
    assert ledger.consume(attempt_id="m1", run_id="r1", allocation_id="engineer_e2e",
                          kind="model", started_at="now", deadline=deadline) == 1
    assert ledger.update_outcome("m1", "failed", deadline) == 2
    assert ledger.reserve_followup(run_id="r1", allocation_id="engineer_e2e",
                                   tool_reservation_id="rt", model_reservation_id="rm",
                                   created_at="now", deadline=deadline) == 3
    assert ledger.mark_uncertain("r1", "worker_exit", deadline) == 4
    doc = ledger.read()
    assert doc["reservations"] == []
    assert len(doc["uncertainReservations"]) == 2
    assert doc["consumedAttempts"][0]["outcome"] == "failed"
    assert ledger.summary("engineer_e2e")["available"] == {"model": 0, "tool": 0}


def test_ledger_uses_stable_lock_and_bounded_wait(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(path, lock, "auth")
    handle = lock.open("r+")
    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    ledger = BudgetLedger(path, lock, "auth", lock_timeout=0.03)
    started = time.monotonic()
    with pytest.raises(BudgetError, match="lock deadline"):
        ledger.consume(attempt_id="m1", run_id="r", allocation_id="hello_llm",
                       kind="model", started_at="now", deadline=time.monotonic() + 1)
    assert time.monotonic() - started < 0.2
    fcntl.flock(handle, fcntl.LOCK_UN)
    handle.close()


def test_ledger_missing_corrupt_or_wrong_identity_fails_closed(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    ledger = BudgetLedger(path, lock, "auth")
    with pytest.raises(BudgetError):
        ledger.read()
    path.write_text("not-json")
    with pytest.raises(BudgetError):
        ledger.read()
    path.write_text(json.dumps({}))
    with pytest.raises(BudgetError):
        ledger.read()
    secure_path, secure_lock = tmp_path / "secure.json", tmp_path / "secure.lock"
    BudgetLedger.initialize_for_test(secure_path, secure_lock, "auth")
    secure_path.chmod(0o644)
    secure_ledger = BudgetLedger(secure_path, secure_lock, "auth")
    with pytest.raises(BudgetError, match="permissions"):
        secure_ledger.read()


def test_valid_ledger_with_missing_lock_fails_closed_without_rebuilding_or_mutating(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(path, lock, "auth")
    before = path.read_bytes()
    lock.unlink()
    ledger = BudgetLedger(path, lock, "auth")
    with pytest.raises(BudgetError, match="lock is missing"):
        ledger.consume(attempt_id="missing-lock", run_id="r", allocation_id="hello_llm",
                       kind="model", started_at="now", deadline=time.monotonic() + 1)
    assert path.read_bytes() == before
    assert not lock.exists()


def test_independent_processes_contend_for_last_allocation_without_overspend(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(path, lock, "auth")
    context = multiprocessing.get_context("spawn")
    queue = context.Queue()
    processes = [context.Process(target=consume_last, args=(str(path), str(lock), queue)) for _ in range(2)]
    for process in processes: process.start()
    for process in processes: process.join(3)
    assert sorted(queue.get(timeout=1) for _ in processes) == ["consumed", "denied"]
    assert len(BudgetLedger(path, lock, "auth").read()["consumedAttempts"]) == 1


def test_failed_atomic_replace_preserves_previous_complete_json(tmp_path: Path, monkeypatch) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(path, lock, "auth")
    before = path.read_text()
    ledger = BudgetLedger(path, lock, "auth")
    monkeypatch.setattr("app.budget.os.replace", lambda *_: (_ for _ in ()).throw(OSError("disk")))
    with pytest.raises(OSError):
        ledger.consume(attempt_id="a", run_id="r", allocation_id="hello_llm", kind="model",
                       started_at="now", deadline=time.monotonic() + 1)
    assert path.read_text() == before
    assert ledger.read()["revision"] == 0
    path.write_text("not-json")
    with pytest.raises(BudgetError):
        ledger.read()
    path.write_text(json.dumps({}))
    with pytest.raises(BudgetError):
        ledger.read()


def test_trace_is_ordered_restricted_and_distinguishes_request_evidence(tmp_path: Path) -> None:
    writer = TraceWriter(tmp_path, "run-1")
    writer.write("budget.consumed", "model", {"attemptId": "a", "revision": 1})
    writer.write("model.request.started", "model", {"attemptId": "a"})
    writer.write("model.request.completed", "model", {"attemptId": "a", "outcome": "unknown"})
    writer.close()
    records = [json.loads(line) for line in (tmp_path / "run-1.jsonl").read_text().splitlines()]
    assert [record["sequence"] for record in records] == [1, 2, 3]
    assert [record["event"] for record in records] == [
        "budget.consumed", "model.request.started", "model.request.completed"]
    assert (tmp_path / "run-1.jsonl").stat().st_mode & 0o777 == 0o600


def test_trace_rejects_unknown_fields_before_persistence(tmp_path: Path) -> None:
    writer = TraceWriter(tmp_path, "run-safe")
    with pytest.raises(TraceError, match="allowlisted"):
        writer.write("budget.consumed", "model", {"attemptId": "a", "revision": 1,
                                                    "apiKey": "secret-sentinel"})
    writer.close()
    assert "secret-sentinel" not in (tmp_path / "run-safe.jsonl").read_text()


def test_trace_persistence_failure_is_reported_fail_closed(tmp_path: Path, monkeypatch) -> None:
    writer = TraceWriter(tmp_path, "run-fsync")
    monkeypatch.setattr("app.observability.os.fsync", lambda *_: (_ for _ in ()).throw(OSError("disk")))
    with pytest.raises(TraceError, match="persistence failed"):
        writer.write("run.error", "finished", {"category": "trace", "code": "TRACE_FAILED",
                                                  "message": "safe"})
    writer.stream.close()


def test_supervisor_uses_spawn_and_grants_only_matching_phase() -> None:
    outcome = Supervisor(run_timeout=2).execute(
        "tests.test_control:spawn_success", {"value": 7, "phases": ["model"]}, run_id="run-success")
    assert outcome.result == {"value": 7}
    assert outcome.error_code is None


def test_supervisor_terminates_unresponsive_worker_with_bounded_cleanup() -> None:
    outcome = Supervisor(run_timeout=0.08, cleanup_timeout=0.3).execute(
        "tests.test_control:spawn_block", {"seconds": 5}, run_id="run-block")
    assert outcome.result is None
    assert outcome.error_code == "DEADLINE_EXCEEDED"
    assert outcome.cleanup_ms <= 1000


def test_supervisor_rejects_late_worker_result() -> None:
    outcome = Supervisor(run_timeout=0.2, cleanup_timeout=0.1).execute(
        "tests.test_control:spawn_late_result", {"seconds": 2, "phases": ["model"]}, run_id="run-late")
    assert outcome.result is None and outcome.error_code == "DEADLINE_EXCEEDED"


def test_default_network_guard_blocks_before_os_and_in_spawn_worker() -> None:
    with pytest.raises(ConnectionError, match="disabled"):
        socket.create_connection(("127.0.0.1", 3001), timeout=0.01)
    with pytest.raises(ConnectionError, match="disabled"):
        socket.getaddrinfo("example.invalid", 443)
    outcome = Supervisor(run_timeout=2).execute(
        "tests.test_control:spawn_network_probe", {"phases": ["model"]}, run_id="run-network-probe")
    assert outcome.error_code is None
    assert outcome.result == {"status": "blocked", "error_type": "NetworkBlockedError"}


def test_supervisor_fails_closed_on_wrong_phase_and_worker_crash() -> None:
    wrong = Supervisor(run_timeout=1).execute(
        "tests.test_control:spawn_wrong_phase", {"phases": ["model"]}, run_id="run-wrong")
    crashed = Supervisor(run_timeout=1).execute(
        "tests.test_control:spawn_crash", {"phases": ["model"]}, run_id="run-crash")
    assert wrong.result is None and wrong.error_code in {"PHASE_DENIED", "INTERNAL_ERROR"}
    assert crashed.result is None and crashed.error_code in {"IPC_FAILED", "WORKER_EXITED"}


def test_supervisor_owns_ledger_trace_admission_and_final_publish(tmp_path: Path) -> None:
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-controlled")
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_controlled_success", {"phases": ["model", "tool", "model"], "command": "run"},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-controlled")
    trace.close()
    assert outcome.error_code is None and outcome.result == {"status": "completed", "answer": "safe", "toolCallId": "call-1"}
    doc = ledger.read()
    assert doc["revision"] == 7  # model consume/result, reserve, tool consume/result, model consume/result
    assert len(doc["consumedAttempts"]) == 3
    assert all(item["outcome"] == "succeeded" for item in doc["consumedAttempts"])
    events = [json.loads(line)["event"] for line in (tmp_path / "traces" / "run-controlled.jsonl").read_text().splitlines()]
    assert "budget.reserved" in events and "run.completed" in events


def test_supervisor_wraps_native_runtime_with_fake_model_and_adapter(tmp_path: Path) -> None:
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-native")
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_native_runtime", {"phases": ["model", "tool", "model"]},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-native")
    trace.close()
    assert outcome.error_code is None
    assert outcome.result["status"] == "completed"
    assert outcome.result["answer"].endswith("369 笔。")
    assert len(ledger.read()["consumedAttempts"]) == 3


def test_controlled_path_denies_tool_when_followup_allocation_is_exhausted(tmp_path: Path) -> None:
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    # Consume the allocation's only model/tool capacity with an unrelated run.
    deadline = time.monotonic() + 2
    ledger.consume(attempt_id="existing-model", run_id="other", allocation_id="engineer_e2e", kind="model", started_at="now", deadline=deadline)
    ledger.consume(attempt_id="existing-tool", run_id="other", allocation_id="engineer_e2e", kind="tool", started_at="now", deadline=deadline)
    trace = TraceWriter(tmp_path / "traces", "run-denied")
    outcome = Supervisor(run_timeout=2).execute_controlled(
        "tests.test_control:spawn_controlled_success", {"phases": ["model", "tool", "model"]},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-denied")
    trace.close()
    assert outcome.result is None and outcome.error_code == "BUDGET_EXHAUSTED"
    assert not any(item["runId"] == "run-denied" and item["kind"] == "tool" for item in ledger.read()["consumedAttempts"])


def test_controlled_path_reserves_tool_and_model2_atomically(tmp_path: Path) -> None:
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    deadline = time.monotonic() + 2
    ledger.consume(attempt_id="existing-tool", run_id="other", allocation_id="engineer_e2e",
                   kind="tool", started_at="now", deadline=deadline)
    trace = TraceWriter(tmp_path / "traces", "run-atomic")
    outcome = Supervisor(run_timeout=2).execute_controlled(
        "tests.test_control:spawn_controlled_success", {"phases": ["model", "tool", "model"]},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-atomic")
    trace.close()
    assert outcome.error_code == "BUDGET_EXHAUSTED"
    doc = ledger.read()
    assert not any(item["runId"] == "run-atomic" and item["kind"] == "tool" for item in doc["consumedAttempts"])
    assert not any(item["runId"] == "run-atomic" for item in doc["reservations"])


def test_supervisor_full_60_second_configuration_stops_local_block_and_cleans_up() -> None:
    outcome = Supervisor(run_timeout=60.0, cleanup_timeout=0.5).execute(
        "tests.test_control:spawn_block", {"seconds": 65, "phases": ["model"]}, run_id="run-60s")
    assert outcome.result is None and outcome.error_code == "DEADLINE_EXCEEDED"
    assert 59_000 <= outcome.duration_ms < 62_000
    assert outcome.cleanup_ms <= 1000


def test_supervisor_does_not_block_on_slow_ledger_persistence(tmp_path: Path) -> None:
    class SlowLedger(BudgetLedger):
        def consume(self, **kwargs):
            time.sleep(2)
            raise BudgetError("late persistence")

    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = SlowLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-slow-ledger")
    started = time.monotonic()
    outcome = Supervisor(run_timeout=0.5, cleanup_timeout=0.1).execute_controlled(
        "tests.test_control:spawn_controlled_success", {"phases": ["model"]},
        ledger=ledger, trace=trace, allocation_id="hello_llm", run_id="run-slow-ledger")
    trace.close()
    assert outcome.result is None and outcome.error_code == "CONTROL_FAILED"
    assert time.monotonic() - started < 1.0


def test_supervisor_does_not_block_on_slow_trace_persistence(tmp_path: Path) -> None:
    class SlowTrace(TraceWriter):
        def write(self, *args, **kwargs):
            time.sleep(2)
            return super().write(*args, **kwargs)

    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = SlowTrace(tmp_path / "traces", "run-slow-trace")
    started = time.monotonic()
    outcome = Supervisor(run_timeout=0.1, cleanup_timeout=0.1).execute_controlled(
        "tests.test_control:spawn_controlled_success", {"phases": ["model"]},
        ledger=ledger, trace=trace, allocation_id="hello_llm", run_id="run-slow-trace")
    trace.stream.close()
    assert outcome.result is None and outcome.error_code == "CONTROL_FAILED"
    assert time.monotonic() - started < 0.5


def test_supervisor_bounds_blocking_ipc_send() -> None:
    class StalledConnection:
        def send(self, _message):
            time.sleep(2)

    started = time.monotonic()
    with pytest.raises(ControlTimeout):
        Supervisor(run_timeout=1)._bounded_call(StalledConnection().send, {"type": "event"},
                                                deadline=time.monotonic() + 0.05)
    assert time.monotonic() - started < 0.3

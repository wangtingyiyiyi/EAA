from __future__ import annotations

import fcntl
import json
import multiprocessing
import os
import socket
import struct
import time
from pathlib import Path

import pytest
import httpx

from app.budget import (ALLOCATIONS, BudgetError, BudgetLedger, QA_EV18_ALLOCATION, QA_EV18_APPROVAL_ID,
                         RERUN_ALLOCATION, RERUN_APPROVAL_ID, initial_ledger, initial_ledger_v2_for_test,
                         initial_ledger_v3_for_test, upgrade_v1_for_test, upgrade_v2_for_test, validate_ledger)
from app.observability import TraceError, TraceWriter
from app.supervisor import ControlTimeout, Supervisor, WorkerAdmission
from evaluation.evaluator import evaluate_trace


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


def spawn_partial_ipc(_connection, _run_id: str, _payload: dict) -> None:
    # Write a valid frame length followed by only a prefix of the payload. The
    # parent Pipe poll becomes readable while Connection.recv must remain blocked.
    fd = _connection.fileno()
    partial = b'{"type":"phase.request"'
    os.write(fd, struct.pack("!i", 128))
    os.write(fd, partial)
    time.sleep(5)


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


def spawn_native_gateway_failure(connection, run_id: str, payload: dict) -> dict:
    from app.runtime import NativeRuntime
    from tests.test_runtime import FakeModel

    class Adapter:
        def execute(self, _period, _tool_call_id):
            raise RuntimeError(payload.get("message", "gateway unavailable"))

    runtime = NativeRuntime(model=FakeModel(), adapter=Adapter(), admission=WorkerAdmission(connection, run_id))
    return runtime.run("2026年10月的销售额是多少，有多少订单？", run_id).as_dict()


def spawn_production_mock_run(connection, run_id: str, payload: dict) -> dict:
    from app.gateway_client import GatewayClient
    from app.runtime import NativeRuntime
    from tests.test_runtime import EVIDENCE, FakeModel

    def body():
        return {"status": "ok", "tool": "get_sales_metrics", "context": {
            "analysisId": EVIDENCE.analysis_id, "analysisAsOf": EVIDENCE.analysis_as_of,
            "datasetVersion": EVIDENCE.dataset_version, "metricDefinitionVersion": EVIDENCE.metric_definition_version,
            "calculationVersion": EVIDENCE.calculation_version, "timezone": EVIDENCE.timezone,
            "currency": EVIDENCE.currency, "metric": EVIDENCE.metric, "scope": {},
            "comparisonMode": "single", "comparisonBasis": None,
            "currentPeriod": {"start": EVIDENCE.current_period.start, "endExclusive": EVIDENCE.current_period.end_exclusive},
            "baselinePeriod": None, "baselineTruncated": False, "coverageStatus": "complete",
        }, "current": {"salesAmount": EVIDENCE.sales_amount, "orderCount": EVIDENCE.order_count,
                        "averageOrderValue": EVIDENCE.average_order_value},
        "baseline": None, "change": None, "matching": {"current": "has_orders", "baseline": None}, "warnings": []}

    def handler(request):
        if payload.get("gateway_error"):
            return httpx.Response(503, json={"status": "error", "tool": "get_sales_metrics",
                                             "code": "DATA_SOURCE_UNAVAILABLE", "message": "safe",
                                             "analysisId": None, "retryable": True}, request=request)
        return httpx.Response(200, json=body(), request=request)

    class Adapter(GatewayClient):
        pass

    admission = WorkerAdmission(connection, run_id)
    events = lambda event, phase, data: connection.send({"type": "event", "runId": run_id,
                                                          "phase": phase, "event": event, "data": data})
    gateway = Adapter(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="x" * 32,
                      transport=httpx.MockTransport(handler))
    try:
        events("config.validated", "initialized", {"provider": "deepseek", "model": "deepseek-flash",
               "thinking": "disabled", "stream": False, "maxTokens": 1024, "retry": 0, "executionMode": "mock"})
        return NativeRuntime(model=FakeModel(call_id=f"call_{run_id}"), adapter=gateway, admission=admission,
                             emit=events).run(payload.get("question", "2026年10月的销售额是多少，有多少订单？"), run_id).as_dict()
    finally:
        gateway.close()


def consume_last(path: str, lock: str, queue) -> None:
    ledger = BudgetLedger(Path(path), Path(lock), "auth", lock_timeout=1)
    try:
        ledger.consume(attempt_id=f"attempt-{os.getpid()}", run_id=f"run-{os.getpid()}",
                       allocation_id="hello_llm", kind="model", started_at="now",
                       deadline=time.monotonic() + 2)
        queue.put("consumed")
    except BudgetError:
        queue.put("denied")


def claim_rerun(path: str, lock: str, queue, run_id: str) -> None:
    ledger = BudgetLedger(Path(path), Path(lock), "auth", lock_timeout=1)
    try:
        ledger.authorize_rerun(run_id=run_id, question="2026年10月的销售额是多少，有多少订单？",
                               deadline=time.monotonic() + 2)
        queue.put("claimed")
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


def test_rerun_policy_upgrade_preserves_history_and_single_use(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    deadline = time.monotonic() + 2
    before = initial_ledger("auth")
    before["revision"] = 14
    before["consumedAttempts"] = [
        {"attemptId": "hello-m", "runId": "hello", "allocationId": "hello_llm", "kind": "model", "startedAt": "old", "outcome": "succeeded"},
        {"attemptId": "hello-t", "runId": "hello-tool", "allocationId": "hello_tool_calling", "kind": "model", "startedAt": "old", "outcome": "succeeded"},
        {"attemptId": "eng-m", "runId": "eng", "allocationId": "engineer_e2e", "kind": "model", "startedAt": "old", "outcome": "succeeded"},
        {"attemptId": "eng-t", "runId": "eng", "allocationId": "engineer_e2e", "kind": "tool", "startedAt": "old", "outcome": "succeeded"},
        {"attemptId": "rep-m", "runId": "rep", "allocationId": "repair_reserve", "kind": "model", "startedAt": "old", "outcome": "succeeded"},
        {"attemptId": "rep-t", "runId": "rep", "allocationId": "repair_reserve", "kind": "tool", "startedAt": "old", "outcome": "succeeded"},
    ]
    before["reservations"] = [{"reservationId": "eng-active", "runId": "eng", "allocationId": "engineer_e2e", "kind": "model", "createdAt": "old"}]
    before["uncertainReservations"] = [{"reservationId": "rep-uncertain", "runId": "rep", "allocationId": "repair_reserve", "kind": "model", "createdAt": "old", "reason": "repair"}]
    validate_ledger(before, "auth")
    path.write_text(json.dumps(before, separators=(",", ":")) + "\n"); path.chmod(0o600)
    lock.touch(mode=0o600)
    upgraded = upgrade_v1_for_test(before, "auth")
    assert upgraded["schemaVersion"] == 2 and upgraded["totalLimits"] == {"model": 10, "tool": 4}
    assert upgraded["revision"] == 15
    assert upgraded["consumedAttempts"] == before["consumedAttempts"]
    assert upgraded["reservations"] == before["reservations"]
    assert upgraded["uncertainReservations"] == before["uncertainReservations"]
    upgraded_path = tmp_path / "v2.json"; upgraded_path.write_text(json.dumps(upgraded, separators=(",", ":")) + "\n"); upgraded_path.chmod(0o600)
    upgraded_lock = tmp_path / "v2.lock"; upgraded_lock.touch(mode=0o600)
    v2 = BudgetLedger(upgraded_path, upgraded_lock, "auth")
    with pytest.raises(BudgetError):
        v2.consume(attempt_id="unauthorized", run_id="no-claim", allocation_id=RERUN_ALLOCATION,
                   kind="model", started_at="now", deadline=deadline)
    with pytest.raises(BudgetError):
        v2.reserve_followup(run_id="no-claim", allocation_id=RERUN_ALLOCATION,
                            tool_reservation_id="bad-tool", model_reservation_id="bad-model",
                            created_at="now", deadline=deadline)
    assert v2.authorize_rerun(run_id="rerun-1", question="2026年10月的销售额是多少，有多少订单？", deadline=deadline) == upgraded["revision"] + 1
    with pytest.raises(BudgetError):
        v2.authorize_rerun(run_id="rerun-1", question="2026年10月的销售额是多少，有多少订单？", deadline=deadline)
    with pytest.raises(BudgetError):
        v2.authorize_rerun(run_id="rerun-2", question="other", deadline=deadline)
    final = v2.read()
    assert final["experimentAllocations"][RERUN_ALLOCATION]["limits"] == {"model": 2, "tool": 1}
    assert final["experimentAllocations"]["qa_e2e"]["limits"] == ALLOCATIONS["qa_e2e"]
    assert v2.summary("qa_e2e")["available"] == {"model": 2, "tool": 1}
    assert v2.summary(RERUN_ALLOCATION)["available"] == {"model": 2, "tool": 1}
    assert final["singleUseAuthorizations"] == [{"runId": "rerun-1", "caseId": "EVAL-S01-A-001", "status": "claimed", "approvalId": RERUN_APPROVAL_ID}]


def test_ev18_v3_upgrade_preserves_v2_claim_and_allows_one_qa_claim(tmp_path: Path) -> None:
    before = initial_ledger_v2_for_test("auth")
    before["revision"] = 30
    before["singleUseAuthorizations"] = [{"runId": "rerun-1", "caseId": "EVAL-S01-A-001",
                                            "status": "claimed", "approvalId": RERUN_APPROVAL_ID}]
    consumed = []
    for index, allocation in enumerate(("hello_llm", "hello_tool_calling", "engineer_e2e", "qa_e2e", "qa_e2e", "repair_reserve", RERUN_ALLOCATION, RERUN_ALLOCATION)):
        consumed.append({"attemptId": f"hist-m-{index}", "runId": "rerun-1" if allocation == RERUN_ALLOCATION else f"hist-{index}", "allocationId": allocation,
                         "kind": "model", "startedAt": "old", "outcome": "succeeded"})
    for index, allocation in enumerate(("engineer_e2e", "qa_e2e", RERUN_ALLOCATION, "repair_reserve")):
        consumed.append({"attemptId": f"hist-t-{index}", "runId": "rerun-1" if allocation == RERUN_ALLOCATION else f"hist-t-{index}", "allocationId": allocation,
                         "kind": "tool", "startedAt": "old", "outcome": "succeeded"})
    before["consumedAttempts"] = consumed
    before["reservations"] = [{"reservationId": "active-eng", "runId": "active-eng", "allocationId": "engineer_e2e",
                                "kind": "model", "createdAt": "old"}]
    before["uncertainReservations"] = [{"reservationId": "uncertain-repair", "runId": "uncertain-repair",
                                         "allocationId": "repair_reserve", "kind": "model", "createdAt": "old", "reason": "worker_exit"}]
    validate_ledger(before, "auth")
    upgraded = upgrade_v2_for_test(before, "auth")
    assert upgraded["schemaVersion"] == 3 and upgraded["revision"] == 31
    assert upgraded["totalLimits"] == {"model": 12, "tool": 5}
    assert upgraded["singleUseAuthorizations"] == before["singleUseAuthorizations"]
    assert upgraded["consumedAttempts"] == before["consumedAttempts"]
    assert upgraded["reservations"] == before["reservations"]
    assert upgraded["uncertainReservations"] == before["uncertainReservations"]
    assert upgraded["experimentAllocations"][QA_EV18_ALLOCATION]["limits"] == {"model": 2, "tool": 1}
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    path.write_text(json.dumps(upgraded, separators=(",", ":")) + "\n"); path.chmod(0o600); lock.touch(mode=0o600)
    ledger = BudgetLedger(path, lock, "auth")
    with pytest.raises(BudgetError):
        ledger.consume(attempt_id="qa-no-claim", run_id="qa-1", allocation_id=QA_EV18_ALLOCATION,
                       kind="model", started_at="now", deadline=time.monotonic() + 1)
    ledger.authorize_qa_recheck(run_id="qa-1", question="2026年10月的销售额是多少，有多少订单？",
                                deadline=time.monotonic() + 1)
    with pytest.raises(BudgetError):
        ledger.authorize_qa_recheck(run_id="qa-2", question="2026年10月的销售额是多少，有多少订单？",
                                    deadline=time.monotonic() + 1)
    ledger.consume(attempt_id="qa-m1", run_id="qa-1", allocation_id=QA_EV18_ALLOCATION,
                   kind="model", started_at="now", deadline=time.monotonic() + 1)
    assert ledger.summary(QA_EV18_ALLOCATION)["available"] == {"model": 1, "tool": 1}


def test_supervisor_v3_qa_mock_run_is_single_use_and_persists_latency(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    doc = initial_ledger_v3_for_test("auth")
    path.write_text(json.dumps(doc, separators=(",", ":")) + "\n"); path.chmod(0o600); lock.touch(mode=0o600)
    ledger = BudgetLedger(path, lock, "auth")
    trace = TraceWriter(tmp_path / "traces", "qa-ev18-run")
    payload = {"phases": ["model", "tool", "model"], "command": "run",
               "question": "2026年10月的销售额是多少，有多少订单？", "answerValidation": True}
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_production_mock_run", payload, ledger=ledger, trace=trace,
        allocation_id=QA_EV18_ALLOCATION, run_id="qa-ev18-run")
    trace.close()
    assert outcome.result and outcome.result["status"] == "completed"
    records = [json.loads(line) for line in (tmp_path / "traces" / "qa-ev18-run.jsonl").read_text().splitlines()]
    completed = [item for item in records if item["event"] in {"model.request.completed", "tool.execution.completed"}]
    assert len(completed) == 3 and all(type(item["data"].get("latencyMs")) is int and item["data"]["latencyMs"] >= 0 for item in completed)
    doc = ledger.read()
    assert len(doc["qaSingleUseAuthorizations"]) == 1
    assert ledger.summary(QA_EV18_ALLOCATION)["available"] == {"model": 0, "tool": 0}
    second_trace = TraceWriter(tmp_path / "traces", "qa-ev18-run-2")
    second = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_production_mock_run", payload, ledger=ledger, trace=second_trace,
        allocation_id=QA_EV18_ALLOCATION, run_id="qa-ev18-run-2")
    second_trace.close()
    assert second.result is None and second.error_code == "BUDGET_EXHAUSTED"


def test_supervisor_rerun_admission_is_run_bound_and_single_use(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(initial_ledger_v2_for_test("auth"), separators=(",", ":")) + "\n"); path.chmod(0o600)
    lock.touch(mode=0o600)
    ledger = BudgetLedger(path, lock, "auth")
    trace = TraceWriter(tmp_path / "traces", "rerun-1")
    payload = {"phases": ["model", "tool", "model"], "command": "run",
               "question": "2026年10月的销售额是多少，有多少订单？"}
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_controlled_success", payload, ledger=ledger, trace=trace,
        allocation_id=RERUN_ALLOCATION, run_id="rerun-1")
    trace.close()
    assert outcome.error_code is None
    assert ledger.read()["singleUseAuthorizations"][0]["runId"] == "rerun-1"
    assert [item["kind"] for item in ledger.read()["consumedAttempts"]] == ["model", "tool", "model"]
    assert ledger.summary(RERUN_ALLOCATION)["available"] == {"model": 0, "tool": 0}
    denied_trace = TraceWriter(tmp_path / "traces", "rerun-2")
    denied = Supervisor(run_timeout=1).execute_controlled(
        "tests.test_control:spawn_controlled_success", payload, ledger=ledger,
        trace=denied_trace, allocation_id=RERUN_ALLOCATION, run_id="rerun-2")
    denied_trace.close()
    assert denied.error_code == "BUDGET_EXHAUSTED"


def test_v1_v2_mixed_top_level_shapes_fail_closed() -> None:
    doc = initial_ledger("auth")
    doc["policyVersion"] = "S01-A-RERUN-1"
    with pytest.raises(BudgetError):
        validate_ledger(doc, "auth")


def test_rerun_claim_concurrency_allows_only_one_process(tmp_path: Path) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    path.write_text(json.dumps(initial_ledger_v2_for_test("auth"), separators=(",", ":")) + "\n"); path.chmod(0o600)
    lock.touch(mode=0o600)
    context = multiprocessing.get_context("spawn")
    queue = context.Queue()
    processes = [context.Process(target=claim_rerun, args=(str(path), str(lock), queue, f"run-{i}")) for i in range(2)]
    for process in processes: process.start()
    for process in processes: process.join(3)
    assert sorted(queue.get(timeout=1) for _ in processes) == ["claimed", "denied"]
    assert len(BudgetLedger(path, lock, "auth").read()["singleUseAuthorizations"]) == 1


def test_rerun_claim_fail_closed_on_missing_lock_replace_failure_and_deadline(tmp_path: Path, monkeypatch) -> None:
    path, lock = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    path.write_text(json.dumps(initial_ledger_v2_for_test("auth"), separators=(",", ":")) + "\n"); path.chmod(0o600)
    lock.touch(mode=0o600)
    ledger = BudgetLedger(path, lock, "auth")
    before = path.read_bytes()
    lock.unlink()
    with pytest.raises(BudgetError):
        ledger.authorize_rerun(run_id="missing-lock", question="2026年10月的销售额是多少，有多少订单？", deadline=time.monotonic() + 1)
    assert path.read_bytes() == before
    lock.touch(mode=0o600)
    monkeypatch.setattr("app.budget.os.replace", lambda *_: (_ for _ in ()).throw(OSError("disk")))
    with pytest.raises(OSError):
        ledger.authorize_rerun(run_id="replace-failure", question="2026年10月的销售额是多少，有多少订单？", deadline=time.monotonic() + 1)
    assert path.read_bytes() == before
    monkeypatch.undo()
    with pytest.raises(BudgetError):
        ledger.authorize_rerun(run_id="expired", question="2026年10月的销售额是多少，有多少订单？", deadline=time.monotonic() - 1)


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


def test_supervisor_bounds_blocking_ipc_receive_and_send() -> None:
    context = multiprocessing.get_context("spawn")
    parent, child = context.Pipe(duplex=True)
    supervisor = Supervisor()
    try:
        with pytest.raises(ControlTimeout):
            supervisor._bounded_call(parent.recv, deadline=time.monotonic() + 0.03)
        class BlockingSender:
            def send(self, _message):
                time.sleep(1)
        with pytest.raises(ControlTimeout):
            supervisor._bounded_call(BlockingSender().send, {"type": "phase.denied"}, deadline=time.monotonic() + 0.03)
    finally:
        parent.close(); child.close()


def test_execute_controlled_bounds_real_spawn_receive_before_budget_or_publish(tmp_path: Path, monkeypatch) -> None:
    class WrappedConnection:
        def __init__(self, inner): self.inner = inner; self.poll_observed = False; self.recv_entered = False
        def poll(self, *args):
            value = self.inner.poll(*args)
            self.poll_observed = self.poll_observed or value
            return value
        def recv(self):
            self.recv_entered = True
            return self.inner.recv()
        def send(self, value): return self.inner.send(value)
        def close(self): return self.inner.close()

    real_context = multiprocessing.get_context("spawn")
    class ContextProxy:
        def Pipe(self, *args, **kwargs):
            parent, child = real_context.Pipe(*args, **kwargs)
            return WrappedConnection(parent), child
        def __getattr__(self, name): return getattr(real_context, name)
    monkeypatch.setattr("app.supervisor.multiprocessing.get_context", lambda _name: ContextProxy())
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-ipc-recv")
    started = time.monotonic()
    wrapped = {}
    def pipe(_self, *args, **kwargs):
        parent, child = real_context.Pipe(*args, **kwargs)
        wrapped["parent"] = WrappedConnection(parent)
        return wrapped["parent"], child
    ContextProxy.Pipe = pipe
    outcome = Supervisor(run_timeout=1.0, cleanup_timeout=0.2).execute_controlled(
        "tests.test_control:spawn_partial_ipc", {"phases": ["model"]}, ledger=ledger,
        trace=trace, allocation_id="hello_llm", run_id="run-ipc-recv")
    trace.close()
    assert outcome.error_code == "DEADLINE_EXCEEDED"
    assert time.monotonic() - started < 1.5
    assert wrapped["parent"].poll_observed and wrapped["parent"].recv_entered
    assert ledger.read()["consumedAttempts"] == []
    assert not multiprocessing.active_children()


def test_execute_controlled_bounds_real_spawn_phase_denial_send(tmp_path: Path, monkeypatch) -> None:
    class WrappedConnection:
        def __init__(self, inner): self.inner = inner; self.denied_send_entered = False
        def poll(self, *args): return self.inner.poll(*args)
        def recv(self): return self.inner.recv()
        def send(self, value):
            if isinstance(value, dict) and value.get("type") == "phase.denied":
                self.denied_send_entered = True
                time.sleep(2.0)
            return self.inner.send(value)
        def close(self): return self.inner.close()

    real_context = multiprocessing.get_context("spawn")
    class ContextProxy:
        def Pipe(self, *args, **kwargs):
            parent, child = real_context.Pipe(*args, **kwargs)
            return WrappedConnection(parent), child
        def __getattr__(self, name): return getattr(real_context, name)
    monkeypatch.setattr("app.supervisor.multiprocessing.get_context", lambda _name: ContextProxy())
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-ipc-deny-send")
    wrapped = {}
    def pipe(_self, *args, **kwargs):
        parent, child = real_context.Pipe(*args, **kwargs)
        wrapped["parent"] = WrappedConnection(parent)
        return wrapped["parent"], child
    ContextProxy.Pipe = pipe
    outcome = Supervisor(run_timeout=1.0, cleanup_timeout=0.2).execute_controlled(
        "tests.test_control:spawn_wrong_phase", {"phases": ["model"]}, ledger=ledger,
        trace=trace, allocation_id="hello_llm", run_id="run-ipc-deny-send")
    trace.close()
    assert outcome.error_code == "DEADLINE_EXCEEDED"
    assert wrapped["parent"].denied_send_entered
    assert ledger.read()["consumedAttempts"] == []
    assert not multiprocessing.active_children()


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


def test_supervisor_preserves_gateway_failure_and_marks_followup_uncertain(tmp_path: Path) -> None:
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-gateway-failure")
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_native_gateway_failure", {"phases": ["model", "tool", "model"]},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-gateway-failure")
    trace.close()
    assert outcome.result is None
    assert outcome.error_code == "INTERNAL_ERROR"
    doc = ledger.read()
    assert doc["reservations"] == []
    assert len(doc["uncertainReservations"]) == 1
    assert len(doc["consumedAttempts"]) == 2
    assert [item["outcome"] for item in doc["consumedAttempts"]] == ["succeeded", "failed"]


def test_spawn_production_mock_run_persists_trace_evaluator_shape(tmp_path: Path) -> None:
    from tests.test_runtime import EVIDENCE
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-production-mock")
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_production_mock_run", {"phases": ["model", "tool", "model"], "answerValidation": True},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-production-mock")
    trace.close()
    records = [json.loads(line) for line in (tmp_path / "traces" / "run-production-mock.jsonl").read_text().splitlines()]
    report = evaluate_trace({"caseId": "EVAL-S01-A-001", "expected": {
        "metric": EVIDENCE.metric, "currency": EVIDENCE.currency,
        "currentPeriod": EVIDENCE.current_period.as_wire(), "salesAmount": EVIDENCE.sales_amount,
        "orderCount": EVIDENCE.order_count}}, "run-production-mock", records, ledger.read(), security_verified=True)
    assert outcome.result and outcome.result["status"] == "completed"
    assert next(item for item in report.checks if item.check_id == "EV-11").status == "PASS"
    assert next(item for item in report.checks if item.check_id == "EV-13").status == "PASS"
    assert report.status == "FAIL"  # mock execution must not pass EV-01 as real
    assert [item["outcome"] for item in ledger.read()["consumedAttempts"]] == ["succeeded", "succeeded", "succeeded"]
    names = [record["event"] for record in records]
    assert names.index("tool.execution.completed") < names.index("tool.response.validated") < names.index("evidence.accepted")
    completed = next(record for record in records if record["event"] == "tool.execution.completed")
    assert completed["data"]["httpStatus"] == 200


def test_spawn_production_mock_gateway_error_stops_before_model2(tmp_path: Path) -> None:
    ledger_path, lock_path = tmp_path / "ledger.json", tmp_path / "ledger.lock"
    BudgetLedger.initialize_for_test(ledger_path, lock_path, "auth")
    ledger = BudgetLedger(ledger_path, lock_path, "auth")
    trace = TraceWriter(tmp_path / "traces", "run-production-error")
    outcome = Supervisor(run_timeout=3).execute_controlled(
        "tests.test_control:spawn_production_mock_run", {"phases": ["model", "tool", "model"],
                                                           "answerValidation": True, "gateway_error": True},
        ledger=ledger, trace=trace, allocation_id="engineer_e2e", run_id="run-production-error")
    trace.close()
    events = [json.loads(line)["event"] for line in (tmp_path / "traces" / "run-production-error.jsonl").read_text().splitlines()]
    records = [json.loads(line) for line in (tmp_path / "traces" / "run-production-error.jsonl").read_text().splitlines()]
    doc = ledger.read()
    assert outcome.result is None and outcome.error_code == "DATA_SOURCE_UNAVAILABLE"
    assert "model.request.started" not in events[events.index("tool.execution.started") + 1:]
    assert [item["outcome"] for item in doc["consumedAttempts"]] == ["succeeded", "failed"]
    assert len(doc["uncertainReservations"]) == 1 and not doc["reservations"]
    completed = [r for r in records if r["event"] == "tool.execution.completed"]
    tool_attempt = next(item for item in doc["consumedAttempts"] if item["kind"] == "tool")
    assert len(completed) == 1
    assert completed[0]["data"]["attemptId"] == tool_attempt["attemptId"]
    assert completed[0]["data"]["outcome"] == "failed"
    assert completed[0]["data"]["code"] == "DATA_SOURCE_UNAVAILABLE"
    assert completed[0]["data"]["httpStatus"] == 503
    assert completed[0]["data"]["ledgerRevision"] == doc["revision"] - 1
    assert next(record for record in records if record["event"] == "run.error")["data"]["code"] == "DATA_SOURCE_UNAVAILABLE"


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

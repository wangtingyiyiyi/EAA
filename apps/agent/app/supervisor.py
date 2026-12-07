from __future__ import annotations

import importlib
import multiprocessing
import os
import socket
import threading
import time
import uuid
from dataclasses import dataclass
from typing import Any

from .budget import (BudgetError, BudgetLedger, QA_EV18_ALLOCATION, RERUN_ALLOCATION,
                     V1_WEB_ALLOCATIONS, WEB_ACCEPTANCE_CASES, WEB_ACCEPTANCE_POLICIES, WEB_V1_DAILY_ALLOCATION,
                     WEB_V1_DEMO_ACTOR)
from .live_execution import LiveExecution, StopRequested
from .observability import TraceError, TraceWriter


class SupervisorError(RuntimeError):
    pass


class ControlTimeout(SupervisorError):
    pass


class NetworkBlockedError(ConnectionError):
    """Raised before any AF_INET/AF_INET6 socket or DNS operation is attempted."""


_NETWORK_GUARD_INSTALLED = False
_ORIGINAL_SOCKET = socket.socket


def install_network_guard() -> None:
    """Install the test-only structural network guard in the current process."""
    global _NETWORK_GUARD_INSTALLED
    if _NETWORK_GUARD_INSTALLED:
        return

    original_socket = _ORIGINAL_SOCKET

    class GuardedSocket(original_socket):
        def __new__(cls, *args, **kwargs):
            family = kwargs.get("family", args[0] if args else socket.AF_INET)
            if family in (socket.AF_INET, socket.AF_INET6):
                raise NetworkBlockedError("Network sockets are disabled in tests")
            return super().__new__(cls)

    def blocked(*_args, **_kwargs):
        raise NetworkBlockedError("DNS/network operations are disabled in tests")

    socket.socket = GuardedSocket
    socket.create_connection = blocked
    socket.getaddrinfo = blocked
    socket.gethostbyname = blocked
    socket.gethostbyname_ex = blocked
    socket.gethostbyaddr = blocked
    _NETWORK_GUARD_INSTALLED = True


ALLOWED_MESSAGE_TYPES = {"phase.request", "phase.result", "run.result", "event"}
PHASE_LIMITS = {"model": 20.0, "tool": 14.0, "validating": 20.0}
RUN_PHASES = ("model", "tool", "model")
DECLINE_PHASES = (*RUN_PHASES, "tool", "model")


def _load_entry(reference: str):
    module_name, function_name = reference.split(":", 1)
    return getattr(importlib.import_module(module_name), function_name)


def _worker_main(connection, run_id: str, entry: str, payload: dict[str, Any]) -> None:
    """Spawn-safe worker wrapper. It has no Ledger or Trace path."""
    try:
        if os.environ.get("EAA_TEST_NETWORK_BLOCK") == "1":
            install_network_guard()
        result = _load_entry(entry)(connection, run_id, payload)
        connection.send({"type": "run.result", "runId": run_id, "result": result})
    except BaseException:
        try:
            connection.send({"type": "run.result", "runId": run_id,
                             "error": {"code": "INTERNAL_ERROR"}})
        except (BrokenPipeError, EOFError, OSError):
            pass
    finally:
        connection.close()


@dataclass(frozen=True)
class SupervisedOutcome:
    run_id: str
    result: Any | None
    error_code: str | None
    duration_ms: int
    cleanup_ms: int


class Supervisor:
    def __init__(self, run_timeout: float = 60.0, cleanup_timeout: float = 1.0,
                 clock=time.monotonic):
        self.run_timeout = run_timeout
        self.cleanup_timeout = cleanup_timeout
        self.clock = clock

    def _bounded_call(self, function, *args, deadline: float, stop=None,
                      unsettled_control: bool = False, **kwargs):
        """Bound a potentially blocking local control operation.

        The helper is deliberately a daemon thread, not a new worker process. If a
        platform fsync/IPC call cannot be interrupted, the supervisor fails closed
        and never treats the late operation as permission or success.
        """
        result: list[Any] = []
        failure: list[BaseException] = []

        def invoke() -> None:
            try:
                result.append(function(*args, **kwargs))
            except BaseException as error:  # hand the safe control error to parent
                failure.append(error)

        if stop is not None and stop.is_set():
            raise StopRequested()
        thread = threading.Thread(target=invoke, name="agent-control-op", daemon=True)
        thread.start()
        if stop is None:
            thread.join(max(0.0, deadline - self.clock()))
        else:
            while thread.is_alive() and self.clock() < deadline:
                if stop.is_set():
                    raise StopRequested(unsettled_control=unsettled_control)
                thread.join(min(0.02, max(0.0, deadline - self.clock())))
        if thread.is_alive():
            raise ControlTimeout("Control operation deadline exceeded")
        if failure:
            raise failure[0]
        return result[0] if result else None

    def execute(self, entry: str, payload: dict[str, Any], run_id: str | None = None) -> SupervisedOutcome:
        run_id = run_id or f"run_{uuid.uuid4().hex}"
        started = self.clock()
        deadline = started + self.run_timeout
        context = multiprocessing.get_context("spawn")
        parent, child = context.Pipe(duplex=True)
        process = context.Process(target=_worker_main, args=(child, run_id, entry, payload))
        process.start()
        child.close()
        result = None
        error_code: str | None = None
        expected_phase = 0
        phase_order = tuple(payload.get("phases", ("model", "tool", "model")))
        if not phase_order or any(phase not in PHASE_LIMITS for phase in phase_order):
            process.terminate()
            process.join(timeout=self.cleanup_timeout)
            parent.close()
            return SupervisedOutcome(run_id, None, "PHASE_DENIED", 0, 0)
        used_attempts: set[str] = set()
        active_phase_deadline: float | None = None
        try:
            while self.clock() < deadline:
                effective_deadline = min(deadline, active_phase_deadline or deadline)
                if self.clock() >= effective_deadline:
                    error_code = "DEADLINE_EXCEEDED"
                    break
                if parent.poll(min(0.02, max(0.0, effective_deadline - self.clock()))):
                    try:
                        message = parent.recv()
                    except EOFError:
                        error_code = "IPC_FAILED"
                        break
                    if not isinstance(message, dict) or message.get("type") not in ALLOWED_MESSAGE_TYPES \
                            or message.get("runId") != run_id:
                        error_code = "IPC_INVALID"
                        break
                    if message["type"] == "phase.request":
                        attempt_id = message.get("attemptId")
                        phase = message.get("phase")
                        if expected_phase >= len(phase_order) or phase != phase_order[expected_phase] \
                                or not isinstance(attempt_id, str) or attempt_id in used_attempts:
                            parent.send({"type": "phase.denied", "runId": run_id,
                                         "attemptId": attempt_id, "code": "PHASE_DENIED"})
                            error_code = "PHASE_DENIED"
                            break
                        used_attempts.add(attempt_id)
                        expected_phase += 1
                        phase_deadline = min(deadline, self.clock() + PHASE_LIMITS[phase])
                        if self.clock() >= phase_deadline:
                            error_code = "DEADLINE_EXCEEDED"
                            break
                        active_phase_deadline = phase_deadline
                        parent.send({"type": "phase.granted", "runId": run_id,
                                     "attemptId": attempt_id, "phaseDeadline": phase_deadline,
                                     "runDeadline": deadline})
                    elif message["type"] == "run.result":
                        if expected_phase != len(phase_order):
                            error_code = "PHASE_DENIED"
                            break
                        if "error" in message:
                            error_code = message["error"].get("code", "INTERNAL_ERROR")
                        else:
                            result = message.get("result")
                        break
                elif not process.is_alive():
                    error_code = "WORKER_EXITED"
                    break
            else:
                error_code = "DEADLINE_EXCEEDED"
        finally:
            cleanup_started = self.clock()
            if process.is_alive():
                process.terminate()
            process.join(timeout=self.cleanup_timeout)
            if process.is_alive():
                process.kill()
                process.join(timeout=self.cleanup_timeout)
            parent.close()
            cleanup_ms = int((self.clock() - cleanup_started) * 1000)
        if result is not None and self.clock() > deadline:
            result = None
            error_code = "DEADLINE_EXCEEDED"
        return SupervisedOutcome(run_id, result, error_code,
                                 int((self.clock() - started) * 1000), cleanup_ms)

    def execute_controlled(self, entry: str, payload: dict[str, Any], *, ledger: BudgetLedger,
                           trace: TraceWriter, allocation_id: str, run_id: str | None = None,
                           execution: LiveExecution | None = None) -> SupervisedOutcome:
        """Run the local Worker protocol with parent-owned budget and Trace evidence.

        This is the Stage-A fake-boundary seam. The Worker never receives Ledger/Trace paths.
        """
        run_id = run_id or f"run_{uuid.uuid4().hex}"
        started = self.clock()
        deadline = started + self.run_timeout
        context = multiprocessing.get_context("spawn")
        parent, child = context.Pipe(duplex=True)
        process = context.Process(target=_worker_main, args=(child, run_id, entry, payload))
        command = payload.get("command")
        requested_phases = tuple(payload.get("phases", RUN_PHASES))
        extended = (allocation_id == WEB_V1_DAILY_ALLOCATION and command == "run"
                    and payload.get("entrypoint") == "web" and requested_phases == DECLINE_PHASES)
        allowed_groups = {"hello-llm": ("model",), "hello-tool-calling": ("model",),
                          "run": DECLINE_PHASES if extended else RUN_PHASES}
        if command in allowed_groups and requested_phases != allowed_groups[command]:
            parent.close(); child.close()
            return SupervisedOutcome(run_id, None, "PHASE_DENIED", 0, 0)
        is_web_acceptance = allocation_id in WEB_ACCEPTANCE_POLICIES
        is_v1_web = allocation_id in V1_WEB_ALLOCATIONS
        if (is_web_acceptance or is_v1_web) and payload.get("entrypoint") != "web":
            parent.close(); child.close()
            return SupervisedOutcome(run_id, None, "PHASE_DENIED", 0, 0)
        if allocation_id in {RERUN_ALLOCATION, QA_EV18_ALLOCATION, *V1_WEB_ALLOCATIONS, *WEB_ACCEPTANCE_POLICIES} \
                and (command != "run" or requested_phases != allowed_groups["run"]):
            parent.close(); child.close()
            return SupervisedOutcome(run_id, None, "PHASE_DENIED", 0, 0)
        if allocation_id == RERUN_ALLOCATION:
            try:
                self._bounded_call(lambda: ledger.authorize_rerun(
                    run_id=run_id, question=payload.get("question", ""), deadline=deadline),
                    deadline=deadline)
                if self.clock() >= deadline:
                    raise ControlTimeout("Rerun authorization deadline exceeded")
            except BudgetError:
                parent.close(); child.close()
                return SupervisedOutcome(run_id, None, "BUDGET_EXHAUSTED", 0, 0)
            except (ControlTimeout, OSError):
                parent.close(); child.close()
                return SupervisedOutcome(run_id, None, "CONTROL_FAILED", 0, 0)
        if is_web_acceptance or allocation_id == QA_EV18_ALLOCATION:
            authorize = ledger.authorize_web_acceptance if is_web_acceptance else ledger.authorize_qa_recheck
            web_options = {"allocation_id": allocation_id} if is_web_acceptance else {}
            try:
                self._bounded_call(lambda: authorize(
                    run_id=run_id, question=payload.get("question", ""), deadline=deadline, **web_options),
                    deadline=deadline)
                if self.clock() >= deadline:
                    raise ControlTimeout("Single-use authorization deadline exceeded")
            except BudgetError:
                parent.close(); child.close()
                return SupervisedOutcome(run_id, None, "BUDGET_EXHAUSTED", 0, 0)
            except (ControlTimeout, OSError):
                parent.close(); child.close()
                return SupervisedOutcome(run_id, None, "CONTROL_FAILED", 0, 0)
        process.start(); child.close()
        phase_order = requested_phases
        expected_phase = 0
        attempt_ids: set[str] = set()
        reservations: dict[str, str] = {}
        consumed: dict[str, str] = {}
        evidence_events: set[str] = set()
        pending_completed: dict[str, tuple[str, str, dict[str, Any]]] = {}
        result = None
        error_code: str | None = None
        active_deadline: float | None = None
        requires_breakdown = False
        admitted: dict[str, str] = {}
        settled: set[str] = set()
        unsettled_control = False
        cleanup_ms = 0

        def safe_trace(event: str, phase: str, data: dict[str, Any]) -> None:
            sequence = self._bounded_call(trace.write, event, phase, data,
                                          deadline=min(deadline, self.clock() + 1.0))
            attempt = data.get("attemptId")
            if (execution is not None and isinstance(attempt, str)
                    and admitted.get(attempt) == phase):
                execution.record(sequence, event, data)

        def control_call(function, *args, interruptible: bool = True, **kwargs):
            operation_deadline = kwargs.pop("deadline", None)
            control_deadline = min(deadline, active_deadline or deadline, operation_deadline or deadline)
            def operation():
                return function(*args, **({"deadline": operation_deadline} if operation_deadline is not None else {}), **kwargs)
            return self._bounded_call(operation, deadline=control_deadline,
                                      stop=execution.stopping if execution and interruptible else None,
                                      unsettled_control=True)

        def send_control(message: dict[str, Any], phase_deadline: float) -> None:
            self._bounded_call(parent.send, message, deadline=min(deadline, phase_deadline))

        def recv_control(phase_deadline: float) -> dict[str, Any]:
            return self._bounded_call(parent.recv, deadline=min(deadline, phase_deadline),
                                      stop=execution.stopping if execution else None)

        try:
            safe_trace("run.started", "initialized", {
                "command": payload.get("command", "test"),
                "caseId": WEB_ACCEPTANCE_CASES[allocation_id] if is_web_acceptance else payload.get("caseId", ""),
                **({"actorId": WEB_V1_DEMO_ACTOR} if is_v1_web else {}),
            })
            if execution is not None and execution.follow_up_source_run_id is not None:
                safe_trace("conversation.follow_up.resolved", "initialized", {
                    "sourceRunId": execution.follow_up_source_run_id,
                    "metric": "paid_sales_amount", "periodIntent": "previous_month",
                })
            while self.clock() < deadline:
                if execution is not None:
                    execution.check_stop()
                effective = min(deadline, active_deadline or deadline)
                if self.clock() >= effective:
                    error_code = "DEADLINE_EXCEEDED"; break
                if not parent.poll(min(0.02, max(0.0, effective - self.clock()))):
                    if not process.is_alive():
                        error_code = "WORKER_EXITED"; break
                    continue
                try:
                    message = recv_control(effective)
                    if execution is not None:
                        execution.check_stop()
                    if self.clock() >= effective:
                        error_code = "DEADLINE_EXCEEDED"; break
                except EOFError:
                    error_code = "IPC_FAILED"; break
                except ControlTimeout:
                    error_code = "DEADLINE_EXCEEDED"; break
                except OSError:
                    error_code = "IPC_FAILED"; break
                if not isinstance(message, dict) or message.get("runId") != run_id \
                        or message.get("type") not in ALLOWED_MESSAGE_TYPES:
                    error_code = "IPC_INVALID"; break
                kind = message.get("kind")
                if message["type"] == "phase.request":
                    phase, attempt_id = message.get("phase"), message.get("attemptId")
                    if (expected_phase >= len(phase_order) or phase != phase_order[expected_phase]
                            or (extended and expected_phase >= len(RUN_PHASES) and not requires_breakdown)) \
                            or not isinstance(attempt_id, str) or attempt_id in attempt_ids:
                        try:
                            send_control({"type": "phase.denied", "runId": run_id, "attemptId": attempt_id, "code": "PHASE_DENIED"}, effective)
                        except ControlTimeout:
                            error_code = "DEADLINE_EXCEEDED"; break
                        except OSError:
                            error_code = "IPC_FAILED"; break
                        error_code = "PHASE_DENIED"; break
                    if phase == "model" and expected_phase == 0:
                        try:
                            revision = control_call(ledger.consume, attempt_id=attempt_id, run_id=run_id,
                                                     allocation_id=allocation_id, kind="model", started_at=str(time.time()), deadline=effective)
                            safe_trace("budget.consumed", phase, {"attemptId": attempt_id, "kind": "model",
                                                                     "allocationId": allocation_id, "revision": revision})
                        except BudgetError:
                            error_code = "BUDGET_EXHAUSTED"; break
                        consumed[attempt_id] = "model"
                    elif phase == "tool":
                        tool_reservation = f"res_{uuid.uuid4().hex}"
                        model_reservation = f"res_{uuid.uuid4().hex}"
                        try:
                            revision = control_call(ledger.reserve_followup, run_id=run_id, allocation_id=allocation_id,
                                                              tool_reservation_id=tool_reservation,
                                                              model_reservation_id=model_reservation,
                                                              created_at=str(time.time()), deadline=effective)
                            reservations.update({tool_reservation: "tool", model_reservation: "model"})
                            safe_trace("budget.reserved", phase, {"reservationIds": [tool_reservation, model_reservation],
                                                                   "allocationId": allocation_id, "units": {"tool": 1, "model": 1},
                                                                   "revision": revision})
                            revision = control_call(ledger.consume, attempt_id=attempt_id, run_id=run_id, allocation_id=allocation_id,
                                                     kind="tool", started_at=str(time.time()), deadline=effective,
                                                     reservation_id=tool_reservation)
                            reservations.pop(tool_reservation, None); consumed[attempt_id] = "tool"
                            safe_trace("budget.consumed", phase, {"attemptId": attempt_id, "kind": "tool",
                                                                     "allocationId": allocation_id, "reservationId": tool_reservation,
                                                                     "revision": revision})
                        except BudgetError:
                            error_code = "BUDGET_EXHAUSTED"; break
                    elif phase == "model" and expected_phase in (2, 4):
                        model_reservation = next(iter(reservations), None)
                        try:
                            revision = control_call(ledger.consume, attempt_id=attempt_id, run_id=run_id, allocation_id=allocation_id,
                                                     kind="model", started_at=str(time.time()), deadline=effective,
                                                     reservation_id=model_reservation)
                            if model_reservation: reservations.pop(model_reservation, None)
                            consumed[attempt_id] = "model"
                            safe_trace("budget.consumed", phase, {"attemptId": attempt_id, "kind": "model",
                                                                     "allocationId": allocation_id, "reservationId": model_reservation,
                                                                     "revision": revision})
                        except BudgetError:
                            error_code = "BUDGET_EXHAUSTED"; break
                    else:
                        error_code = "PHASE_DENIED"; break
                    attempt_ids.add(attempt_id); expected_phase += 1
                    active_deadline = min(deadline, self.clock() + PHASE_LIMITS[phase])
                    if self.clock() >= active_deadline:
                        error_code = "DEADLINE_EXCEEDED"; break
                    # Persistence is not itself permission to call: recheck immediately
                    # before issuing the one-shot phase grant.
                    if self.clock() >= deadline or self.clock() >= active_deadline:
                        error_code = "DEADLINE_EXCEEDED"; break
                    grant = {"type": "phase.granted", "runId": run_id, "attemptId": attempt_id,
                             "phaseDeadline": active_deadline, "runDeadline": deadline}
                    if execution is None:
                        send_control(grant, active_deadline)
                    else:
                        def dispatch_grant():
                            # This is the admission boundary shared with request_stop.
                            execution.check_stop()
                            if self.clock() >= active_deadline:
                                raise ControlTimeout("Phase grant deadline exceeded")
                            parent.send(grant)
                        self._bounded_call(dispatch_grant, deadline=active_deadline, stop=execution.stopping)
                        admitted[attempt_id] = phase
                        safe_trace("phase.admitted", phase, {"attemptId": attempt_id})
                elif message["type"] == "phase.result":
                    attempt_id = message.get("attemptId")
                    if attempt_id not in consumed:
                        error_code = "IPC_INVALID"; break
                    outcome = message.get("outcome", "succeeded")
                    try:
                        revision = control_call(ledger.update_outcome, attempt_id, outcome, effective)
                        settled.add(attempt_id)
                        event_name = f"{consumed[attempt_id]}.request.completed" if consumed[attempt_id] == "model" else "tool.execution.completed"
                        pending = pending_completed.pop(attempt_id, None)
                        data = dict(pending[2]) if pending else {"attemptId": attempt_id}
                        data.update({"attemptId": attempt_id, "outcome": outcome, "ledgerRevision": revision})
                        safe_trace(event_name, consumed[attempt_id], data)
                        evidence_events.add(event_name)
                    except BudgetError:
                        error_code = "LEDGER_FAILED"; break
                elif message["type"] == "event":
                    event = message.get("event")
                    if not isinstance(event, str): error_code = "IPC_INVALID"; break
                    try:
                        data = message.get("data", {})
                        if event in {"model.request.completed", "tool.execution.completed"} and isinstance(data, dict):
                            attempt_id = data.get("attemptId")
                            if isinstance(attempt_id, str):
                                pending_completed[attempt_id] = (event, message.get("phase", "finished"), data)
                            else:
                                raise TraceError("completed event has no attemptId")
                        else:
                            if extended and event == "analysis.branch.selected":
                                branch = data.get("branch") if isinstance(data, dict) else None
                                if ("analysis.branch.selected" in evidence_events or expected_phase != 2
                                        or branch not in ("declined", "increased", "unchanged", "no_orders")):
                                    raise TraceError("Unexpected quarter decision")
                                requires_breakdown = branch == "declined"
                            safe_trace(event, message.get("phase", "finished"), data)
                            evidence_events.add(event)
                    except TraceError: error_code = "TRACE_FAILED"; break
                elif message["type"] == "run.result":
                    # Preserve a structured worker failure even when it ends the
                    # runtime before the remaining phases are requested.
                    if "error" in message:
                        error_code = message["error"].get("code", "INTERNAL_ERROR")
                        break
                    candidate = message.get("result")
                    if isinstance(candidate, dict) and candidate.get("status") == "failed":
                        error = candidate.get("error")
                        error_code = error.get("code", "RUN_FAILED") if isinstance(error, dict) else "RUN_FAILED"
                        result = None
                        break
                    required_phases = len(RUN_PHASES) if extended and not requires_breakdown else len(phase_order)
                    if expected_phase != required_phases: error_code = "PHASE_DENIED"; break
                    result = candidate
                    break
            else:
                error_code = "DEADLINE_EXCEEDED"
        except StopRequested as stop:
            unsettled_control = stop.unsettled_control
            error_code = "CONTROL_FAILED" if unsettled_control else "ANALYSIS_CANCELLED"
        except (BudgetError, TraceError, ControlTimeout, OSError):
            error_code = "CONTROL_FAILED"
        finally:
            cleanup_started = self.clock()
            if process.is_alive(): process.terminate()
            process.join(timeout=self.cleanup_timeout)
            if process.is_alive(): process.kill(); process.join(timeout=self.cleanup_timeout)
            parent.close()
            cleanup_ms = int((self.clock() - cleanup_started) * 1000)
            if execution is not None:
                stopped = execution.seal()
                if process.is_alive() or unsettled_control:
                    execution.blocked = True
                    error_code = "CONTROL_FAILED"
                elif stopped and error_code is None:
                    error_code = "ANALYSIS_CANCELLED"
            if error_code == "ANALYSIS_CANCELLED":
                result = None
                try:
                    cleanup_deadline = min(deadline, self.clock() + self.cleanup_timeout)
                    for attempt_id, kind in consumed.items():
                        if attempt_id in settled:
                            continue
                        revision = self._bounded_call(ledger.update_outcome, attempt_id, "unknown",
                                                      cleanup_deadline, deadline=cleanup_deadline)
                        safe_trace("budget.outcome", "finished", {"attemptId": attempt_id, "kind": kind,
                                   "outcome": "unknown", "revision": revision})
                    if reservations:
                        revision = self._bounded_call(ledger.release, set(reservations), cleanup_deadline,
                                                      deadline=cleanup_deadline)
                        for reservation_id, kind in reservations.items():
                            safe_trace("budget.released", "finished", {"reservationId": reservation_id,
                                       "kind": kind, "reason": "cancelled_before_admission", "revision": revision})
                        reservations.clear()
                    safe_trace("run.cancelled", "finished", {"cleanupMs": cleanup_ms})
                except (BudgetError, TraceError, ControlTimeout, OSError):
                    error_code = "CONTROL_FAILED"
                    execution.blocked = True
            if reservations and not (execution and execution.blocked):
                try:
                    cleanup_deadline = min(deadline, self.clock() + self.cleanup_timeout)
                    revision = control_call(ledger.mark_uncertain, run_id, "worker_or_control_failure",
                                            deadline=cleanup_deadline, interruptible=False)
                    for reservation_id, kind in reservations.items():
                        safe_trace("budget.released", "finished", {"reservationId": reservation_id,
                                                                      "kind": kind,
                                                                      "reason": "uncertain", "revision": revision})
                except Exception:
                    error_code = error_code or "LEDGER_FAILED"
        if error_code and error_code != "ANALYSIS_CANCELLED":
            try:
                if error_code == "DEADLINE_EXCEEDED":
                    safe_trace("run.timeout", "finished", {"phase": "control", "attemptId": None,
                                                              "deadline": deadline, "termination": "worker_terminated",
                                                              "cleanupMs": 0})
                else:
                    safe_trace("run.error", "finished", {"category": "control", "code": error_code,
                                                            "message": "controlled run failed"})
            except Exception:
                pass
        if result is not None and error_code is None \
                and (not isinstance(result, dict) or result.get("status") == "completed"):
            pass
        elif result is not None and error_code is None:
            error_code = (result.get("error") or {}).get("code", "RUN_FAILED") if isinstance(result, dict) else "RUN_FAILED"
            result = None
        required_evidence = {"tool.execution.completed", "tool.response.validated", "evidence.accepted",
                             "message.tool.appended", "answer.validation.completed", "model.response.validated"}
        evidence_complete = not payload.get("answerValidation") or required_evidence.issubset(evidence_events)
        if result is not None and error_code is None and self.clock() < deadline and evidence_complete:
            try:
                safe_trace("run.completed", "finished", {"status": "completed", "durationMs": int((self.clock()-started)*1000),
                                                           "modelAttempts": sum(v == "model" for v in consumed.values()),
                                                           "toolAttempts": sum(v == "tool" for v in consumed.values()),
                                                           "requestEvidence": True, "answerValidation": payload.get("answerValidation", True),
                                                           "evidenceCompleteness": evidence_complete})
            except TraceError:
                result = None; error_code = "TRACE_FAILED"
        elif result is not None and error_code is None and payload.get("answerValidation"):
            result = None
            error_code = "EVIDENCE_INCOMPLETE"
        if result is not None and self.clock() >= deadline:
            result, error_code = None, "DEADLINE_EXCEEDED"
        return SupervisedOutcome(run_id, result, error_code,
                                 int((self.clock()-started)*1000), cleanup_ms)


class WorkerAdmission:
    def __init__(self, connection, run_id: str):
        self.connection = connection
        self.run_id = run_id

    def request(self, phase: str, attempt_id: str) -> float:
        self.connection.send({"type": "phase.request", "runId": self.run_id,
                              "phase": phase, "attemptId": attempt_id})
        response = self.connection.recv()
        if response.get("type") != "phase.granted" or response.get("attemptId") != attempt_id:
            raise SupervisorError("Phase admission denied")
        if time.monotonic() >= response["phaseDeadline"]:
            raise SupervisorError("Phase deadline exceeded before request")
        return response["phaseDeadline"]

    def complete(self, phase: str, attempt_id: str, outcome: str = "succeeded") -> None:
        self.connection.send({"type": "phase.result", "runId": self.run_id,
                              "phase": phase, "attemptId": attempt_id, "outcome": outcome})

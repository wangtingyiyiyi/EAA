from __future__ import annotations

import copy
import fcntl
import json
import os
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .contracts import ContractError, strict_json_loads


LIMITS = {"model": 8, "tool": 3}
ALLOCATIONS = {
    "hello_llm": {"model": 1, "tool": 0},
    "hello_tool_calling": {"model": 1, "tool": 0},
    "engineer_e2e": {"model": 2, "tool": 1},
    "qa_e2e": {"model": 2, "tool": 1},
    "repair_reserve": {"model": 2, "tool": 1},
}
OUTCOMES = {"started", "succeeded", "failed", "timed_out", "unknown"}


class BudgetError(RuntimeError):
    pass


def initial_ledger(authorization_id: str) -> dict[str, Any]:
    if not authorization_id:
        raise BudgetError("Authorization identity is required")
    return {
        "schemaVersion": 1,
        "authorizationId": authorization_id,
        "revision": 0,
        "totalLimits": LIMITS,
        "experimentAllocations": {
            key: {"limits": value} for key, value in ALLOCATIONS.items()
        },
        "reservations": [],
        "consumedAttempts": [],
        "uncertainReservations": [],
    }


def _counts(doc: dict[str, Any], allocation_id: str | None = None) -> dict[str, int]:
    result = {"model": 0, "tool": 0}
    for group in ("reservations", "consumedAttempts", "uncertainReservations"):
        for item in doc[group]:
            required = ({"reservationId", "runId", "allocationId", "kind", "createdAt"}
                        if group == "reservations" else
                        {"reservationId", "runId", "allocationId", "kind", "createdAt", "reason"}
                        if group == "uncertainReservations" else
                        {"attemptId", "runId", "allocationId", "kind", "startedAt", "outcome"})
            allowed = required | ({"reservationId"} if group == "consumedAttempts" else set())
            if not isinstance(item, dict) or not required.issubset(item) or not set(item).issubset(allowed):
                raise BudgetError("Invalid ledger record shape")
            if allocation_id is None or item["allocationId"] == allocation_id:
                result[item["kind"]] += 1
    return result


def validate_ledger(doc: Any, authorization_id: str) -> dict[str, Any]:
    if not isinstance(doc, dict) or set(doc) != {
        "schemaVersion", "authorizationId", "revision", "totalLimits",
        "experimentAllocations", "reservations", "consumedAttempts",
        "uncertainReservations",
    }:
        raise BudgetError("Invalid ledger structure")
    if doc["schemaVersion"] != 1 or doc["authorizationId"] != authorization_id:
        raise BudgetError("Ledger identity mismatch")
    if type(doc["revision"]) is not int or doc["revision"] < 0:
        raise BudgetError("Invalid ledger revision")
    expected_allocations = {key: {"limits": value} for key, value in ALLOCATIONS.items()}
    if doc["totalLimits"] != LIMITS or doc["experimentAllocations"] != expected_allocations:
        raise BudgetError("Ledger limits do not match the frozen policy")
    identifiers: set[str] = set()
    for group in ("reservations", "consumedAttempts", "uncertainReservations"):
        if not isinstance(doc[group], list):
            raise BudgetError("Invalid ledger records")
        for item in doc[group]:
            identity = item.get("reservationId") if group != "consumedAttempts" else item.get("attemptId")
            if not isinstance(identity, str) or not identity or identity in identifiers:
                raise BudgetError("Duplicate ledger identity")
            identifiers.add(identity)
            reservation_identity = item.get("reservationId") if group == "consumedAttempts" else None
            if reservation_identity is not None:
                if not isinstance(reservation_identity, str) or not reservation_identity or reservation_identity in identifiers:
                    raise BudgetError("Duplicate reservation identity")
                identifiers.add(reservation_identity)
            if item.get("allocationId") not in ALLOCATIONS or item.get("kind") not in LIMITS:
                raise BudgetError("Invalid ledger allocation")
            if group == "consumedAttempts" and item.get("outcome") not in OUTCOMES:
                raise BudgetError("Invalid attempt outcome")
    for kind, limit in LIMITS.items():
        if _counts(doc)[kind] > limit:
            raise BudgetError("Global budget exceeded")
    for allocation, limits in ALLOCATIONS.items():
        counts = _counts(doc, allocation)
        if any(counts[kind] > limits[kind] for kind in LIMITS):
            raise BudgetError("Allocation budget exceeded")
    return doc


class BudgetLedger:
    def __init__(self, path: Path, lock_path: Path, authorization_id: str, lock_timeout: float = 1.0):
        self.path = Path(path)
        self.lock_path = Path(lock_path)
        self.authorization_id = authorization_id
        self.lock_timeout = lock_timeout

    @staticmethod
    def initialize_for_test(path: Path, lock_path: Path, authorization_id: str) -> None:
        """Explicit test seam; production commands never call this initializer."""
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        lock_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if path.exists():
            raise BudgetError("Ledger already exists")
        path.write_text(json.dumps(initial_ledger(authorization_id), separators=(",", ":")) + "\n")
        path.chmod(0o600)
        lock_path.touch(mode=0o600, exist_ok=True)

    def read(self) -> dict[str, Any]:
        try:
            self._check_file(self.path)
            self._check_file(self.lock_path)
            doc = strict_json_loads(self.path.read_text())
        except (OSError, ContractError) as error:
            raise BudgetError("Ledger is missing or invalid") from error
        return validate_ledger(doc, self.authorization_id)

    @staticmethod
    def _check_file(path: Path) -> None:
        stat = path.stat()
        if stat.st_uid != os.getuid() or stat.st_mode & 0o077:
            raise BudgetError("Runtime file ownership or permissions are unsafe")

    def _locked(self, deadline: float):
        if not self.lock_path.exists():
            raise BudgetError("Ledger lock is missing")
        self._check_file(self.lock_path)
        handle = self.lock_path.open("r+")
        while True:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return handle
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    handle.close()
                    raise BudgetError("Ledger lock deadline exceeded")
                time.sleep(min(0.01, max(0.0, deadline - time.monotonic())))

    def _write(self, doc: dict[str, Any]) -> None:
        fd, name = tempfile.mkstemp(prefix=".ledger-", dir=self.path.parent)
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w") as stream:
                json.dump(doc, stream, separators=(",", ":"))
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(name, self.path)
            directory = os.open(self.path.parent, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        finally:
            if os.path.exists(name):
                os.unlink(name)

    def mutate(self, operation: Callable[[dict[str, Any]], None], deadline: float) -> int:
        if time.monotonic() >= deadline:
            raise BudgetError("Ledger deadline exceeded")
        handle = self._locked(min(deadline, time.monotonic() + self.lock_timeout))
        try:
            doc = copy.deepcopy(self.read())
            operation(doc)
            validate_ledger(doc, self.authorization_id)
            doc["revision"] += 1
            self._write(doc)
            return doc["revision"]
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)
            handle.close()

    def consume(self, *, attempt_id: str, run_id: str, allocation_id: str, kind: str,
                started_at: str, deadline: float, reservation_id: str | None = None) -> int:
        def operation(doc: dict[str, Any]) -> None:
            if any(item["attemptId"] == attempt_id for item in doc["consumedAttempts"]):
                raise BudgetError("Attempt already exists")
            if reservation_id:
                matches = [item for item in doc["reservations"] if item["reservationId"] == reservation_id]
                if len(matches) != 1 or matches[0]["kind"] != kind or matches[0]["runId"] != run_id:
                    raise BudgetError("Reservation mismatch")
                doc["reservations"].remove(matches[0])
            record = {"attemptId": attempt_id, "runId": run_id, "allocationId": allocation_id,
                      "kind": kind, "startedAt": started_at, "outcome": "started"}
            if reservation_id:
                record["reservationId"] = reservation_id
            doc["consumedAttempts"].append(record)
        return self.mutate(operation, deadline)

    def reserve_followup(self, *, run_id: str, allocation_id: str, tool_reservation_id: str,
                         model_reservation_id: str, created_at: str, deadline: float) -> int:
        def operation(doc: dict[str, Any]) -> None:
            for reservation_id, kind in ((tool_reservation_id, "tool"), (model_reservation_id, "model")):
                doc["reservations"].append({"reservationId": reservation_id, "runId": run_id,
                    "allocationId": allocation_id, "kind": kind, "createdAt": created_at})
        return self.mutate(operation, deadline)

    def update_outcome(self, attempt_id: str, outcome: str, deadline: float) -> int:
        if outcome not in OUTCOMES - {"started"}:
            raise BudgetError("Invalid outcome")
        def operation(doc: dict[str, Any]) -> None:
            matches = [item for item in doc["consumedAttempts"] if item["attemptId"] == attempt_id]
            if len(matches) != 1 or matches[0]["outcome"] != "started":
                raise BudgetError("Attempt cannot be updated")
            matches[0]["outcome"] = outcome
        return self.mutate(operation, deadline)

    def mark_uncertain(self, run_id: str, reason: str, deadline: float) -> int:
        def operation(doc: dict[str, Any]) -> None:
            moving = [item for item in doc["reservations"] if item["runId"] == run_id]
            if not moving:
                raise BudgetError("No reservations to mark uncertain")
            for item in moving:
                doc["reservations"].remove(item)
                doc["uncertainReservations"].append({**item, "reason": reason})
        return self.mutate(operation, deadline)

    def release(self, reservation_ids: set[str], deadline: float) -> int:
        def operation(doc: dict[str, Any]) -> None:
            found = [item for item in doc["reservations"] if item["reservationId"] in reservation_ids]
            if {item["reservationId"] for item in found} != reservation_ids:
                raise BudgetError("Reservation not releasable")
            for item in found:
                doc["reservations"].remove(item)
        return self.mutate(operation, deadline)

    def summary(self, allocation_id: str) -> dict[str, Any]:
        doc = self.read()
        counts = _counts(doc, allocation_id)
        limits = ALLOCATIONS[allocation_id]
        return {"authorizationId": doc["authorizationId"], "revision": doc["revision"],
                "allocationId": allocation_id, "limits": limits, "usedOrHeld": counts,
                "available": {kind: limits[kind] - counts[kind] for kind in LIMITS}}

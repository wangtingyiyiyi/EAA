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
RERUN_LIMITS = {"model": 10, "tool": 4}
RERUN_ALLOCATION = "engineer_e2e_rerun"
RERUN_APPROVAL_ID = "AGENT-S01-A-01-RERUN-GATE1"
V3_LIMITS = {"model": 12, "tool": 5}
QA_EV18_ALLOCATION = "qa_e2e_ev18_recheck"
QA_EV18_APPROVAL_ID = "AGENT-S01-A-01-EV18-GATE1"
WEB_ACCEPTANCE_ALLOCATION = "web_s01_a_acceptance"
WEB_ACCEPTANCE_APPROVAL_ID = "AGENT-S01-A-WEB-ACCEPTANCE-01"
WEB_ACCEPTANCE_POLICY = "S01-A-WEB-ACCEPTANCE-1"
WEB_ACCEPTANCE_QUESTION = "2026年10月的销售额是多少，有多少订单？"
WEB_ACCEPTANCE_CASE = "EVAL-S01-A-WEB-001"
WEB_ACCEPTANCE_LIMITS = {"model": 14, "tool": 6}
WEB_USER_ACCEPTANCE_ALLOCATION = "web_s01_a_user_acceptance"
WEB_USER_ACCEPTANCE_APPROVAL_ID = "AGENT-S01-A-WEB-USER-ACCEPTANCE-01"
WEB_USER_ACCEPTANCE_POLICY = "S01-A-WEB-USER-ACCEPTANCE-1"
WEB_USER_ACCEPTANCE_LIMITS = {"model": 16, "tool": 7}
WEB_S01_B_ALLOCATION = "web_s01_b_acceptance"
WEB_S01_B_APPROVAL_ID = "AGENT-S01-B-WEB-ACCEPTANCE-01"
WEB_S01_B_POLICY = "S01-B-WEB-ACCEPTANCE-1"
WEB_S01_B_LIMITS = {"model": 18, "tool": 8}
WEB_S01_B_QUESTION = "本月销售额是多少？"
WEB_S01_B_CASE = "EVAL-S01-B-WEB-001"
WEB_V1_DEMO_ALLOCATION = "web_v1_demo"
WEB_V1_DEMO_POLICY = "V1-LOCAL-DEMO-1"
WEB_V1_DEMO_APPROVAL_ID = "AGENT-V1-DEMO-01"
WEB_V1_DEMO_ACTOR = "local-sales-director"
WEB_V1_DEMO_LIMITS = {"model": 4, "tool": 2}
WEB_V1_DAILY_ALLOCATION = "web_v1_daily"
WEB_V1_DAILY_POLICY = "V1-LOCAL-DAILY-1"
V1_WEB_ALLOCATIONS = frozenset({WEB_V1_DEMO_ALLOCATION, WEB_V1_DAILY_ALLOCATION})

WEB_ACCEPTANCE_POLICIES = {
    WEB_ACCEPTANCE_ALLOCATION: (4, WEB_ACCEPTANCE_POLICY, WEB_ACCEPTANCE_APPROVAL_ID),
    WEB_USER_ACCEPTANCE_ALLOCATION: (5, WEB_USER_ACCEPTANCE_POLICY, WEB_USER_ACCEPTANCE_APPROVAL_ID),
    WEB_S01_B_ALLOCATION: (6, WEB_S01_B_POLICY, WEB_S01_B_APPROVAL_ID),
}
WEB_ACCEPTANCE_QUESTIONS = {
    WEB_ACCEPTANCE_ALLOCATION: WEB_ACCEPTANCE_QUESTION,
    WEB_USER_ACCEPTANCE_ALLOCATION: WEB_ACCEPTANCE_QUESTION,
    WEB_S01_B_ALLOCATION: WEB_S01_B_QUESTION,
}
WEB_ACCEPTANCE_CASES = {
    WEB_ACCEPTANCE_ALLOCATION: WEB_ACCEPTANCE_CASE,
    WEB_USER_ACCEPTANCE_ALLOCATION: WEB_ACCEPTANCE_CASE,
    WEB_S01_B_ALLOCATION: WEB_S01_B_CASE,
}
CLAIM_FIELDS = {
    RERUN_ALLOCATION: "singleUseAuthorizations",
    QA_EV18_ALLOCATION: "qaSingleUseAuthorizations",
    WEB_ACCEPTANCE_ALLOCATION: "webSingleUseAuthorizations",
    WEB_USER_ACCEPTANCE_ALLOCATION: "webUserSingleUseAuthorizations",
    WEB_S01_B_ALLOCATION: "webS01BSingleUseAuthorizations",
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


def initial_v1_demo_for_test(authorization_id: str) -> dict[str, Any]:
    """Build the isolated demo profile for offline fixtures only."""
    doc = initial_ledger(authorization_id)
    doc.update({
        "policyVersion": WEB_V1_DEMO_POLICY,
        "approvalId": WEB_V1_DEMO_APPROVAL_ID,
        "totalLimits": WEB_V1_DEMO_LIMITS,
        "experimentAllocations": {WEB_V1_DEMO_ALLOCATION: {"limits": WEB_V1_DEMO_LIMITS}},
    })
    return validate_ledger(doc, authorization_id)


def initial_ledger_v2_for_test(authorization_id: str, approval_id: str = RERUN_APPROVAL_ID) -> dict[str, Any]:
    """Explicit offline gate seam; never used by ordinary CLI or production initialization."""
    if not authorization_id or approval_id != RERUN_APPROVAL_ID:
        raise BudgetError("Invalid rerun approval")
    doc = initial_ledger(authorization_id)
    doc.update({
        "schemaVersion": 2,
        "policyVersion": "S01-A-RERUN-1",
        "approvalId": approval_id,
        "totalLimits": RERUN_LIMITS,
        "experimentAllocations": {**doc["experimentAllocations"], RERUN_ALLOCATION: {"limits": {"model": 2, "tool": 1}}},
        "singleUseAuthorizations": [],
    })
    return doc


def upgrade_v1_for_test(doc: dict[str, Any], authorization_id: str,
                        approval_id: str = RERUN_APPROVAL_ID) -> dict[str, Any]:
    """Pure, explicit test conversion preserving every V1 record and order."""
    validate_ledger(doc, authorization_id)
    if doc.get("schemaVersion") != 1 or doc.get("revision") != 14:
        raise BudgetError("Only V1 revision 14 may be upgraded")
    upgraded = copy.deepcopy(doc)
    upgraded.update({
        "schemaVersion": 2,
        "policyVersion": "S01-A-RERUN-1",
        "approvalId": approval_id,
        "revision": doc["revision"] + 1,
        "totalLimits": RERUN_LIMITS,
        "experimentAllocations": {**upgraded["experimentAllocations"], RERUN_ALLOCATION: {"limits": {"model": 2, "tool": 1}}},
        "singleUseAuthorizations": [],
    })
    return validate_ledger(upgraded, authorization_id)


def upgrade_v2_for_test(doc: dict[str, Any], authorization_id: str,
                        approval_id: str = QA_EV18_APPROVAL_ID) -> dict[str, Any]:
    """Pure offline V2-r30 to V3-r31 policy conversion."""
    validate_ledger(doc, authorization_id)
    if doc.get("schemaVersion") != 2 or doc.get("revision") != 30:
        raise BudgetError("Only V2 revision 30 may be upgraded")
    if approval_id != QA_EV18_APPROVAL_ID:
        raise BudgetError("Invalid EV-18 approval")
    upgraded = copy.deepcopy(doc)
    upgraded.update({
        "schemaVersion": 3,
        "policyVersion": "S01-A-EV18-RECHECK-1",
        "approvalId": approval_id,
        "revision": 31,
        "totalLimits": V3_LIMITS,
        "experimentAllocations": {**upgraded["experimentAllocations"], QA_EV18_ALLOCATION: {"limits": {"model": 2, "tool": 1}}},
        "qaSingleUseAuthorizations": [],
    })
    return validate_ledger(upgraded, authorization_id)


def initial_ledger_v3_for_test(authorization_id: str,
                               approval_id: str = QA_EV18_APPROVAL_ID) -> dict[str, Any]:
    if approval_id != QA_EV18_APPROVAL_ID:
        raise BudgetError("Invalid EV-18 approval")
    doc = initial_ledger_v2_for_test(authorization_id)
    doc["revision"] = 0
    doc["schemaVersion"] = 3
    doc["policyVersion"] = "S01-A-EV18-RECHECK-1"
    doc["approvalId"] = approval_id
    doc["totalLimits"] = V3_LIMITS
    doc["experimentAllocations"][QA_EV18_ALLOCATION] = {"limits": {"model": 2, "tool": 1}}
    doc["qaSingleUseAuthorizations"] = []
    return validate_ledger(doc, authorization_id)


def upgrade_v3_for_web_acceptance(doc: dict[str, Any], authorization_id: str) -> dict[str, Any]:
    """Convert the accepted r39 ledger once, preserving the order and contents of old records."""
    validate_ledger(doc, authorization_id)
    if doc["schemaVersion"] != 3 or doc["revision"] != 39:
        raise BudgetError("Only V3 revision 39 may be upgraded")
    upgraded = copy.deepcopy(doc)
    upgraded.update({
        "schemaVersion": 4,
        "policyVersion": WEB_ACCEPTANCE_POLICY,
        "approvalId": WEB_ACCEPTANCE_APPROVAL_ID,
        "revision": 40,
        "totalLimits": WEB_ACCEPTANCE_LIMITS,
        "webSingleUseAuthorizations": [],
    })
    upgraded["experimentAllocations"][WEB_ACCEPTANCE_ALLOCATION] = {"limits": {"model": 2, "tool": 1}}
    return validate_ledger(upgraded, authorization_id)


def upgrade_v4_for_user_acceptance(doc: dict[str, Any], authorization_id: str) -> dict[str, Any]:
    """Add the separately authorized operator Run to the exhausted Web acceptance ledger."""
    validate_ledger(doc, authorization_id)
    if doc["schemaVersion"] != 4 or doc["revision"] != 48 or not doc["webSingleUseAuthorizations"]:
        raise BudgetError("Only the verified V4 revision 48 may be upgraded")
    if _counts(doc, WEB_ACCEPTANCE_ALLOCATION) != {"model": 2, "tool": 1}:
        raise BudgetError("The previous Web allocation must be fully accounted for")
    upgraded = copy.deepcopy(doc)
    upgraded.update({
        "schemaVersion": 5,
        "policyVersion": WEB_USER_ACCEPTANCE_POLICY,
        "approvalId": WEB_USER_ACCEPTANCE_APPROVAL_ID,
        "revision": 49,
        "totalLimits": WEB_USER_ACCEPTANCE_LIMITS,
        "webUserSingleUseAuthorizations": [],
    })
    upgraded["experimentAllocations"][WEB_USER_ACCEPTANCE_ALLOCATION] = {"limits": {"model": 2, "tool": 1}}
    return validate_ledger(upgraded, authorization_id)


def upgrade_v5_for_s01_b_acceptance(doc: dict[str, Any], authorization_id: str) -> dict[str, Any]:
    """Pure conversion. The caller must obtain separate approval before replacing any real Ledger."""
    validate_ledger(doc, authorization_id)
    if doc["schemaVersion"] != 5 or doc["revision"] != 57 or not doc["webUserSingleUseAuthorizations"]:
        raise BudgetError("Only the verified V5 revision 57 may be upgraded")
    if _counts(doc) != WEB_USER_ACCEPTANCE_LIMITS:
        raise BudgetError("The previous Ledger must be fully accounted for")
    upgraded = copy.deepcopy(doc)
    upgraded.update({
        "schemaVersion": 6,
        "policyVersion": WEB_S01_B_POLICY,
        "approvalId": WEB_S01_B_APPROVAL_ID,
        "revision": 58,
        "totalLimits": WEB_S01_B_LIMITS,
        CLAIM_FIELDS[WEB_S01_B_ALLOCATION]: [],
    })
    upgraded["experimentAllocations"][WEB_S01_B_ALLOCATION] = {"limits": {"model": 2, "tool": 1}}
    return validate_ledger(upgraded, authorization_id)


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
    v1_fields = {
        "schemaVersion", "authorizationId", "revision", "totalLimits",
        "experimentAllocations", "reservations", "consumedAttempts",
        "uncertainReservations",
    }
    v2_fields = {
        "schemaVersion", "policyVersion", "approvalId", "authorizationId", "revision", "totalLimits",
        "experimentAllocations", "singleUseAuthorizations", "reservations", "consumedAttempts",
        "uncertainReservations",
    }
    v3_fields = v2_fields | {"qaSingleUseAuthorizations"}
    if not isinstance(doc, dict) or "schemaVersion" not in doc:
        raise BudgetError("Invalid ledger structure")
    if type(doc["schemaVersion"]) is not int or doc.get("authorizationId") != authorization_id:
        raise BudgetError("Ledger identity mismatch")
    version = doc["schemaVersion"]
    if version == 1 and doc.get("policyVersion") == WEB_V1_DEMO_POLICY:
        if set(doc) != v1_fields | {"policyVersion", "approvalId"} or doc["approvalId"] != WEB_V1_DEMO_APPROVAL_ID:
            raise BudgetError("Invalid isolated V1 demo policy")
        expected_limits = WEB_V1_DEMO_LIMITS
        expected_allocations = {WEB_V1_DEMO_ALLOCATION: {"limits": WEB_V1_DEMO_LIMITS}}
    elif version == 1 and doc.get("policyVersion") == WEB_V1_DAILY_POLICY:
        # This ledger is provisioned externally by the authorized local operator.
        expected_limits = doc.get("totalLimits")
        if (set(doc) != v1_fields | {"policyVersion", "approvalId"}
                or not isinstance(doc["approvalId"], str) or not doc["approvalId"].strip()
                or not isinstance(expected_limits, dict) or set(expected_limits) != set(LIMITS)
                or any(type(value) is not int or not 0 < value <= 2**53 - 1
                       for value in expected_limits.values())):
            raise BudgetError("Invalid daily Web budget policy")
        expected_allocations = {WEB_V1_DAILY_ALLOCATION: {"limits": expected_limits}}
    elif version == 1:
        if set(doc) != v1_fields:
            raise BudgetError("Invalid V1 ledger structure")
        expected_limits, expected_allocations = LIMITS, {key: {"limits": value} for key, value in ALLOCATIONS.items()}
    elif version == 2 and doc.get("policyVersion") == "S01-A-RERUN-1" and doc.get("approvalId") == RERUN_APPROVAL_ID:
        if set(doc) != v2_fields:
            raise BudgetError("Invalid V2 ledger structure")
        expected_limits = RERUN_LIMITS
        expected_allocations = {**{key: {"limits": value} for key, value in ALLOCATIONS.items()}, RERUN_ALLOCATION: {"limits": {"model": 2, "tool": 1}}}
        if not isinstance(doc.get("singleUseAuthorizations"), list):
            raise BudgetError("Invalid single-use authorization records")
        for item in doc["singleUseAuthorizations"]:
            if not isinstance(item, dict) or set(item) != {"runId", "caseId", "status", "approvalId"} \
                    or item["approvalId"] != RERUN_APPROVAL_ID or item["status"] != "claimed" \
                    or not isinstance(item["runId"], str) or not item["runId"] \
                    or item["caseId"] != "EVAL-S01-A-001":
                raise BudgetError("Invalid single-use authorization")
        if len(doc["singleUseAuthorizations"]) > 1 or len({item["runId"] for item in doc["singleUseAuthorizations"]}) != len(doc["singleUseAuthorizations"]):
            raise BudgetError("Duplicate single-use run")
    elif (version, doc.get("policyVersion"), doc.get("approvalId")) in {
        (3, "S01-A-EV18-RECHECK-1", QA_EV18_APPROVAL_ID),
        *WEB_ACCEPTANCE_POLICIES.values(),
    }:
        web_allocations = [allocation for allocation, policy in WEB_ACCEPTANCE_POLICIES.items() if policy[0] <= version]
        fields = v3_fields | {CLAIM_FIELDS[allocation] for allocation in web_allocations}
        if set(doc) != fields or not isinstance(doc.get("singleUseAuthorizations"), list) \
                or not isinstance(doc.get("qaSingleUseAuthorizations"), list):
            raise BudgetError("Invalid V3 ledger structure")
        expected_limits = {
            3: V3_LIMITS, 4: WEB_ACCEPTANCE_LIMITS, 5: WEB_USER_ACCEPTANCE_LIMITS, 6: WEB_S01_B_LIMITS,
        }[version]
        expected_allocations = {**{key: {"limits": value} for key, value in ALLOCATIONS.items()},
                                RERUN_ALLOCATION: {"limits": {"model": 2, "tool": 1}},
                                QA_EV18_ALLOCATION: {"limits": {"model": 2, "tool": 1}}}
        for item in doc["singleUseAuthorizations"]:
            if not isinstance(item, dict) or set(item) != {"runId", "caseId", "status", "approvalId"} \
                    or item["approvalId"] != RERUN_APPROVAL_ID or item["status"] != "claimed" \
                    or not isinstance(item["runId"], str) or not item["runId"] \
                    or item["caseId"] != "EVAL-S01-A-001":
                raise BudgetError("Invalid rerun authorization")
        if len(doc["singleUseAuthorizations"]) > 1:
            raise BudgetError("Duplicate rerun run")
        for item in doc["qaSingleUseAuthorizations"]:
            if not isinstance(item, dict) or set(item) != {"runId", "caseId", "status", "approvalId"} \
                    or item["approvalId"] != QA_EV18_APPROVAL_ID or item["status"] != "claimed" \
                    or not isinstance(item["runId"], str) or not item["runId"] \
                    or item["caseId"] != "EVAL-S01-A-001":
                raise BudgetError("Invalid EV-18 authorization")
        if len(doc["qaSingleUseAuthorizations"]) > 1:
            raise BudgetError("Duplicate EV-18 run")
        if ({item["runId"] for item in doc["singleUseAuthorizations"]}
                & {item["runId"] for item in doc["qaSingleUseAuthorizations"]}):
            raise BudgetError("EV-18 run reuses rerun claim")
        previous_runs = {claim["runId"] for field in ("singleUseAuthorizations", "qaSingleUseAuthorizations")
                         for claim in doc[field]}
        for allocation in web_allocations:
            expected_allocations[allocation] = {"limits": {"model": 2, "tool": 1}}
            claims = doc[CLAIM_FIELDS[allocation]]
            approval_id = WEB_ACCEPTANCE_POLICIES[allocation][2]
            if not isinstance(claims, list) or len(claims) > 1:
                raise BudgetError("Duplicate or invalid Web authorization")
            for claim in claims:
                if not isinstance(claim, dict) or set(claim) != {"runId", "caseId", "status", "approvalId"} \
                        or not isinstance(claim["runId"], str) or not claim["runId"] \
                        or claim["runId"] in previous_runs \
                        or claim["caseId"] != WEB_ACCEPTANCE_CASES[allocation] or claim["status"] != "claimed" \
                        or claim["approvalId"] != approval_id:
                    raise BudgetError("Invalid Web authorization")
                previous_runs.add(claim["runId"])
    else:
        raise BudgetError("Unknown ledger policy")
    if type(doc["revision"]) is not int or doc["revision"] < 0:
        raise BudgetError("Invalid ledger revision")
    if doc["totalLimits"] != expected_limits or doc["experimentAllocations"] != expected_allocations:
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
            if item.get("allocationId") not in {key for key in expected_allocations} or item.get("kind") not in LIMITS:
                raise BudgetError("Invalid ledger allocation")
            if group == "consumedAttempts" and item.get("outcome") not in OUTCOMES:
                raise BudgetError("Invalid attempt outcome")
    for kind, limit in expected_limits.items():
        if _counts(doc)[kind] > limit:
            raise BudgetError("Global budget exceeded")
    for allocation, allocation_doc in expected_allocations.items():
        limits = allocation_doc["limits"]
        counts = _counts(doc, allocation)
        if any(counts[kind] > limits[kind] for kind in LIMITS):
            raise BudgetError("Allocation budget exceeded")
    for allocation, field in CLAIM_FIELDS.items():
        if allocation in expected_allocations:
            claims = {item["runId"] for item in doc[field]}
            for group in ("reservations", "consumedAttempts", "uncertainReservations"):
                if any(item["allocationId"] == allocation and item["runId"] not in claims for item in doc[group]):
                    raise BudgetError("Single-use record is not bound to an authorized run")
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
            if allocation_id in CLAIM_FIELDS:
                claims = doc.get(CLAIM_FIELDS[allocation_id], [])
                if not any(item.get("runId") == run_id and item.get("status") == "claimed" for item in claims):
                    raise BudgetError("Single-use run is not authorized")
            if any(item["attemptId"] == attempt_id for item in doc["consumedAttempts"]):
                raise BudgetError("Attempt already exists")
            if reservation_id:
                matches = [item for item in doc["reservations"] if item["reservationId"] == reservation_id]
                if len(matches) != 1 or matches[0]["kind"] != kind or matches[0]["runId"] != run_id \
                        or matches[0]["allocationId"] != allocation_id:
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
            if allocation_id in CLAIM_FIELDS:
                claims = doc.get(CLAIM_FIELDS[allocation_id], [])
                if not any(item.get("runId") == run_id and item.get("status") == "claimed" for item in claims):
                    raise BudgetError("Single-use run is not authorized")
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

    def authorize_rerun(self, *, run_id: str, question: str, deadline: float,
                        approval_id: str = RERUN_APPROVAL_ID) -> int:
        expected = "2026年10月的销售额是多少，有多少订单？"
        if not run_id or question != expected or approval_id != RERUN_APPROVAL_ID:
            raise BudgetError("Rerun authorization denied")
        def operation(doc: dict[str, Any]) -> None:
            if doc.get("schemaVersion") != 2 or doc.get("approvalId") != approval_id:
                raise BudgetError("Rerun policy is not active")
            if doc["singleUseAuthorizations"]:
                raise BudgetError("Rerun already authorized")
            doc["singleUseAuthorizations"].append({"runId": run_id, "caseId": "EVAL-S01-A-001",
                                                     "status": "claimed", "approvalId": approval_id})
        return self.mutate(operation, deadline)

    def authorize_qa_recheck(self, *, run_id: str, question: str, deadline: float,
                             approval_id: str = QA_EV18_APPROVAL_ID) -> int:
        expected = "2026年10月的销售额是多少，有多少订单？"
        if not run_id or question != expected or approval_id != QA_EV18_APPROVAL_ID:
            raise BudgetError("EV-18 authorization denied")
        def operation(doc: dict[str, Any]) -> None:
            if doc.get("schemaVersion") != 3 or doc.get("approvalId") != approval_id:
                raise BudgetError("EV-18 policy is not active")
            if doc["qaSingleUseAuthorizations"]:
                raise BudgetError("EV-18 already authorized")
            doc["qaSingleUseAuthorizations"].append({"runId": run_id, "caseId": "EVAL-S01-A-001",
                                                       "status": "claimed", "approvalId": approval_id})
        return self.mutate(operation, deadline)

    def authorize_web_acceptance(self, *, run_id: str, question: str, deadline: float,
                                 allocation_id: str = WEB_ACCEPTANCE_ALLOCATION) -> int:
        if not run_id or allocation_id not in WEB_ACCEPTANCE_QUESTIONS or question != WEB_ACCEPTANCE_QUESTIONS[allocation_id]:
            raise BudgetError("Web acceptance authorization denied")
        policy = WEB_ACCEPTANCE_POLICIES[allocation_id]

        def operation(doc: dict[str, Any]) -> None:
            if (doc["schemaVersion"], doc["policyVersion"], doc["approvalId"]) != policy:
                raise BudgetError("Web acceptance policy is not active")
            claims = doc[CLAIM_FIELDS[allocation_id]]
            if claims:
                raise BudgetError("Web acceptance already claimed")
            claims.append({"runId": run_id, "caseId": WEB_ACCEPTANCE_CASES[allocation_id], "status": "claimed",
                           "approvalId": policy[2]})

        return self.mutate(operation, deadline)

    def summary(self, allocation_id: str) -> dict[str, Any]:
        doc = self.read()
        counts = _counts(doc, allocation_id)
        try:
            limits = doc["experimentAllocations"][allocation_id]["limits"]
        except (KeyError, TypeError) as error:
            raise BudgetError("Allocation is not active in this ledger policy") from error
        return {"authorizationId": doc["authorizationId"], "revision": doc["revision"],
                "allocationId": allocation_id, "limits": limits, "usedOrHeld": counts,
                "available": {kind: limits[kind] - counts[kind] for kind in LIMITS}}

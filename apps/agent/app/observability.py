from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


class TraceError(RuntimeError):
    pass


EVENT_FIELDS = {
    "run.started": {"command", "caseId", "actorId"},
    "conversation.follow_up.resolved": {"sourceRunId", "metric", "periodIntent"},
    "config.validated": {"provider", "model", "thinking", "stream", "maxTokens", "retry", "executionMode"},
    "budget.reserved": {"reservationId", "reservationIds", "kind", "units", "allocationId", "revision"},
    "budget.consumed": {"attemptId", "kind", "allocationId", "revision", "reservationId"},
    "budget.released": {"reservationId", "kind", "reason", "revision"},
    "budget.outcome": {"attemptId", "kind", "outcome", "revision"},
    "phase.admitted": {"attemptId"},
    "model.request.started": {"attemptId", "round", "toolChoice", "responseFormat", "tool", "tools", "messages"},
    "model.request.completed": {"attemptId", "responseId", "model", "finishReason", "latencyMs", "usage", "outcome", "ledgerRevision"},
    "model.response.validated": {"attemptId", "responseId", "toolCall", "toolCalls", "finalSalesAnswer", "finalRegionRanking", "finalQuarterAnalysis", "rawFinalContent"},
    "tool.call.proposed": {"toolCallId", "toolName", "arguments"},
    "tool.call.validated": {"toolCallId", "toolName", "currentPeriod", "periodIntent", "dimension", "validation"},
    "tool.execution.started": {"attemptId", "toolCallId", "route", "request"},
    "tool.execution.completed": {"attemptId", "httpStatus", "latencyMs", "code", "outcome", "ledgerRevision"},
    "tool.response.validated": {"analysisId", "response", "errorType"},
    "evidence.accepted": {"toolCallId", "analysisId", "evidence"},
    "message.tool.appended": {"toolCallId", "projection"},
    "analysis.branch.selected": {"branch", "analysisId", "nextTool", "dimension"},
    "answer.validation.completed": {"attemptId", "finalSalesAnswer", "finalRegionRanking", "finalQuarterAnalysis", "checks", "answer"},
    "run.error": {"category", "code", "message"},
    "run.timeout": {"phase", "attemptId", "deadline", "termination", "cleanupMs"},
    "run.cancelled": {"cleanupMs"},
    "run.completed": {"status", "durationMs", "modelAttempts", "toolAttempts", "requestEvidence", "answerValidation", "evidenceCompleteness"},
}


class TraceWriter:
    def __init__(self, directory: Path, run_id: str, start: float | None = None):
        self.directory = Path(directory)
        self.run_id = run_id
        self.start = time.monotonic() if start is None else start
        self.sequence = 0
        try:
            self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            self.path = self.directory / f"{run_id}.jsonl"
            descriptor = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            self.stream = os.fdopen(descriptor, "w")
        except OSError as error:
            raise TraceError("Trace initialization failed") from error

    def write(self, event: str, phase: str, data: dict[str, Any]) -> int:
        if not isinstance(data, dict):
            raise TraceError("Invalid trace data")
        allowed = EVENT_FIELDS.get(event)
        if allowed is None or not set(data).issubset(allowed):
            raise TraceError("Trace event is not allowlisted")
        self.sequence += 1
        record = {"schemaVersion": 1, "runId": self.run_id, "sequence": self.sequence,
                  "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                  "elapsedMs": max(0, int((time.monotonic() - self.start) * 1000)),
                  "event": event, "phase": phase, "data": data}
        try:
            self.stream.write(json.dumps(record, separators=(",", ":"), ensure_ascii=False) + "\n")
            self.stream.flush()
            os.fsync(self.stream.fileno())
        except OSError as error:
            raise TraceError("Trace persistence failed") from error
        return self.sequence

    def close(self) -> None:
        try:
            self.stream.close()
        except OSError as error:
            raise TraceError("Trace close failed") from error

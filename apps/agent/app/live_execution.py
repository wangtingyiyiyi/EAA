from __future__ import annotations

from threading import Event, Lock
from uuid import uuid4


class StopRequested(Exception):
    def __init__(self, *, unsettled_control: bool = False):
        self.unsettled_control = unsettled_control


class LiveExecution:
    """Request-scoped control and the public subset of persisted execution events."""

    def __init__(self, *, follow_up_source_run_id: str | None = None):
        self.run_id = f"run_{uuid4().hex}"
        self.follow_up_source_run_id = follow_up_source_run_id
        self.stopping = Event()
        self.blocked = False
        self._lock = Lock()
        self._sealed = False
        self._steps: dict[str, dict] = {}

    def request_stop(self) -> bool:
        with self._lock:
            if self._sealed:
                return self.stopping.is_set()
            self.stopping.set()
            return True

    def check_stop(self) -> None:
        with self._lock:
            if self.stopping.is_set():
                raise StopRequested()

    def seal(self) -> bool:
        with self._lock:
            self._sealed = True
            return self.stopping.is_set()

    def record(self, sequence: int, event: str, data: dict) -> None:
        attempt = data.get("attemptId")
        if not isinstance(attempt, str):
            return
        with self._lock:
            if event in ("model.request.started", "tool.execution.started") and attempt in self._steps:
                return
            if event == "model.request.started":
                phase = ("understand" if data.get("round") == 1 else
                         "answer" if data.get("toolChoice") == "none" else "decide_breakdown")
                self._steps[attempt] = {"sequence": sequence, "phase": phase, "state": "running"}
            elif event == "tool.execution.started":
                route = data.get("route")
                phase = {
                    "/internal/tools/compare_east_china_sales": "compare_quarter",
                    "/internal/tools/breakdown_east_china_sales": "breakdown",
                    "/internal/tools/rank_regions": "rank_regions",
                }.get(route if isinstance(route, str) else None, "query_sales")
                self._steps[attempt] = {"sequence": sequence, "phase": phase, "state": "running"}
            elif event in ("model.request.completed", "tool.execution.completed") and attempt in self._steps:
                step = self._steps[attempt]
                step["state"] = "succeeded" if data.get("outcome") == "succeeded" else "failed"
                if type(data.get("latencyMs")) is int and data["latencyMs"] >= 0:
                    step["durationMs"] = data["latencyMs"]

    def snapshot(self, terminal: str | None = None) -> dict:
        with self._lock:
            state = terminal or ("stopping" if self.stopping.is_set() else "running")
            steps = [dict(step) for step in self._steps.values()]
        if terminal in ("cancelled", "failed"):
            for step in steps:
                if step["state"] == "running":
                    step["state"] = terminal
        return {"runId": self.run_id, "state": state, "steps": steps}

from __future__ import annotations

import fcntl
import json
import logging
import os
import sqlite3
import stat
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from threading import Lock

from .analysis import analysis_error
from .live_execution import LiveExecution

Analyze = Callable[[str, LiveExecution], tuple[int, dict]]
_logger = logging.getLogger("uvicorn.error")


def _stop_receipt(request_id: str, run_id: str | None, accepted: bool) -> tuple[int, dict]:
    status = 202 if accepted else 200
    _logger.info("analysis.stop.handled requestId=%s runId=%s status=%d", request_id, run_id, status)
    return status, {"status": "stopping" if accepted else "settled", "requestId": request_id}


def _private_file(path: Path) -> int:
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    info = os.fstat(fd)
    if info.st_uid != os.getuid() or info.st_mode & 0o077 or not stat.S_ISREG(info.st_mode):
        os.close(fd)
        raise PermissionError("Conversation file ownership or permissions are unsafe")
    return fd


class DailyConversation:
    """The current conversation for the trusted local sales director."""

    def __init__(self, path: Path):
        parent = path.parent.lstat()
        if parent.st_uid != os.getuid() or parent.st_mode & 0o077 or not stat.S_ISDIR(parent.st_mode):
            raise PermissionError("Conversation directory ownership or permissions are unsafe")
        self.path = path
        self._active_lock = Lock()
        self._active: tuple[str, LiveExecution] | None = None
        self._owner = os.fdopen(_private_file(path.with_suffix(".lock")), "r+")
        try:
            # Prevent a second process from recovering a question the first still owns.
            fcntl.flock(self._owner, fcntl.LOCK_EX | fcntl.LOCK_NB)
            os.close(_private_file(path))
            with closing(self._connect()) as db, db:
                db.execute("""CREATE TABLE IF NOT EXISTS turns (
                    sequence INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL,
                    question TEXT NOT NULL, http_status INTEGER, response TEXT
                )""")
                db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS one_pending_turn
                    ON turns ((1)) WHERE response IS NULL""")
                status, response = analysis_error("ANALYSIS_INTERRUPTED")
                db.execute("UPDATE turns SET http_status = ?, response = ? WHERE response IS NULL",
                           (status, json.dumps(response, ensure_ascii=False)))
        except BaseException:
            self._owner.close()
            raise

    def close(self) -> None:
        self._owner.close()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, timeout=1)

    def history(self) -> dict:
        with closing(self._connect()) as db:
            rows = db.execute("SELECT request_id, question, response FROM turns ORDER BY sequence").fetchall()
        with self._active_lock:
            active = self._active
        turns = []
        for request_id, question, stored in rows:
            response = json.loads(stored) if stored is not None else None
            execution = response.pop("execution", None) if response is not None else None
            if response is None and active and active[0] == request_id:
                execution = active[1].snapshot()
            turn = {"requestId": request_id, "question": question, "response": response}
            if execution is not None:
                turn["execution"] = execution
            turns.append(turn)
        return {"turns": turns}

    def stop(self, request_id: str) -> tuple[int, dict]:
        with self._active_lock:
            active = self._active
            execution = active[1] if active and active[0] == request_id else None
            accepted = execution.request_stop() if execution else False
        if execution:
            return _stop_receipt(request_id, execution.run_id, accepted)
        with closing(self._connect()) as db:
            row = db.execute("SELECT response FROM turns WHERE request_id = ?", (request_id,)).fetchone()
        if row and row[0] is not None:
            return _stop_receipt(request_id, json.loads(row[0]).get("runId"), False)
        _logger.info("analysis.stop.handled requestId=%s runId=None status=404", request_id)
        return analysis_error("TURN_NOT_FOUND")

    def submit(self, request_id: str, question: str, execute: Analyze) -> tuple[int, dict]:
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("SELECT question, http_status, response FROM turns WHERE request_id = ?",
                                  (request_id,)).fetchone()
            if previous:
                prior_question, status, response = previous
                if prior_question != question:
                    return analysis_error("REQUEST_ID_CONFLICT")
                if response is not None:
                    stored = json.loads(response)
                    stored.pop("execution", None)
                    return status, stored
                return 202, {"status": "pending", "requestId": request_id}
            if db.execute("SELECT 1 FROM turns WHERE response IS NULL").fetchone():
                return analysis_error("ANALYSIS_BUSY")
            with self._active_lock:
                if self._active and self._active[1].blocked:
                    return analysis_error("ANALYSIS_STOP_UNCONFIRMED")
            db.execute("INSERT INTO turns (request_id, question) VALUES (?, ?)", (request_id, question))

        execution = LiveExecution()
        with self._active_lock:
            self._active = request_id, execution
        try:
            status, response = execute(question, execution)
        except Exception:
            status, response = analysis_error("ANALYSIS_FAILED")
        execution.seal()
        if response.get("error", {}).get("code") == "BUDGET_EXHAUSTED":
            response = {**response, "error": {**response["error"],
                        "message": "当前问答额度已用完，仍可查看已有结果。"}}
        stored = response
        if response.get("runId") == execution.run_id:
            terminal = ("completed" if response["status"] == "completed" else "cancelled"
                        if response["error"]["code"] == "ANALYSIS_CANCELLED" else "failed")
            stored = {**response, "execution": execution.snapshot(terminal)}
        with closing(self._connect()) as db, db:
            db.execute("UPDATE turns SET http_status = ?, response = ? WHERE request_id = ?",
                       (status, json.dumps(stored, ensure_ascii=False), request_id))
        with self._active_lock:
            if self._active == (request_id, execution) and not execution.blocked:
                self._active = None
        return status, response

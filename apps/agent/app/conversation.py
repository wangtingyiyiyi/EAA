from __future__ import annotations

import fcntl
import json
import logging
import os
import re
import sqlite3
import stat
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from threading import Lock
from uuid import uuid4

from .analysis import analysis_error
from .live_execution import LiveExecution
from .tools import MonthIntent, expected_month_window, parse_timestamp

Analyze = Callable[[str, LiveExecution], tuple[int, dict]]
_logger = logging.getLogger("uvicorn.error")
_CURRENT_SALES_QUESTIONS = {"本月销售额是多少", "本月销售额", "这个月卖了多少"}
_PREVIOUS_MONTH_FOLLOW_UPS = {"那上月呢", "那上个月呢", "上月呢", "上个月呢"}
_UNSPECIFIED_FOLLOW_UPS = {"那呢", "那这个呢"}


def _question_key(question: str) -> str:
    return "".join(question.split()).rstrip("？?")


def _sales_source_run(previous: tuple[str, str | None] | None) -> str | None:
    if not previous or _question_key(previous[0]) not in _CURRENT_SALES_QUESTIONS or previous[1] is None:
        return None
    try:
        response = json.loads(previous[1])
        run_id = response["runId"]
        if response["status"] != "completed" or not isinstance(run_id, str) or not re.fullmatch(r"run_[0-9a-f]{32}", run_id):
            return None
        result = response["result"]
        if {"comparison", "ranking", "quarter"} & result.keys():
            return None
        reference = parse_timestamp(result["analysisAsOf"])
        period = result["period"]
        window = (parse_timestamp(period["start"]), parse_timestamp(period["endExclusive"]))
        if window == expected_month_window(MonthIntent("current_month"), reference) and window[0] < window[1]:
            return run_id
    except (KeyError, TypeError, AttributeError, ValueError):
        return None
    return None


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
    """One writable conversation and its read-only history for the local sales director."""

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
                db.execute("BEGIN IMMEDIATE")
                db.execute("""CREATE TABLE IF NOT EXISTS conversations (
                    sequence INTEGER PRIMARY KEY,
                    id TEXT NOT NULL UNIQUE,
                    previous_id TEXT UNIQUE REFERENCES conversations(id)
                )""")
                if not db.execute("SELECT 1 FROM conversations LIMIT 1").fetchone():
                    db.execute("INSERT INTO conversations (id) VALUES (?)", (str(uuid4()),))
                db.execute("""CREATE TABLE IF NOT EXISTS turns (
                    sequence INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL,
                    conversation_id TEXT NOT NULL REFERENCES conversations(id),
                    question TEXT NOT NULL, http_status INTEGER, response TEXT
                )""")
                if "conversation_id" not in {row[1] for row in db.execute("PRAGMA table_info(turns)")}:
                    db.execute("ALTER TABLE turns ADD COLUMN conversation_id TEXT REFERENCES conversations(id)")
                    db.execute("UPDATE turns SET conversation_id = ?", (self._current_id(db),))
                db.execute("CREATE INDEX IF NOT EXISTS turns_by_conversation ON turns (conversation_id, sequence)")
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
        db = sqlite3.connect(self.path, timeout=1)
        db.execute("PRAGMA foreign_keys = ON")
        return db

    @staticmethod
    def _current_id(db: sqlite3.Connection) -> str:
        return db.execute("SELECT id FROM conversations ORDER BY sequence DESC LIMIT 1").fetchone()[0]

    def _busy_error(self, db: sqlite3.Connection) -> str | None:
        if db.execute("SELECT 1 FROM turns WHERE response IS NULL").fetchone():
            return "ANALYSIS_BUSY"
        with self._active_lock:
            if self._active and self._active[1].blocked:
                return "ANALYSIS_STOP_UNCONFIRMED"
        return None

    def history(self, conversation_id: str | None = None) -> dict | None:
        with closing(self._connect()) as db:
            db.execute("BEGIN")
            current = self._current_id(db)
            selected = current if conversation_id is None else conversation_id
            if selected != current and not db.execute("SELECT 1 FROM conversations WHERE id = ?", (selected,)).fetchone():
                return None
            rows = db.execute("""SELECT request_id, question, response FROM turns
                WHERE conversation_id = ? ORDER BY sequence""", (selected,)).fetchall()
            can_start_new = selected == current and self._busy_error(db) is None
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
        return {"conversationId": selected, "isCurrent": selected == current,
                "canStartNew": can_start_new, "turns": turns}

    def start_new(self, expected_id: str) -> tuple[int, dict]:
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            current = self._current_id(db)
            if expected_id != current:
                previous, = db.execute("SELECT previous_id FROM conversations WHERE id = ?", (current,)).fetchone()
                if expected_id != previous:
                    return analysis_error("CONVERSATION_READ_ONLY")
                selected = current
            else:
                if code := self._busy_error(db):
                    return analysis_error(code)
                selected = str(uuid4())
                db.execute("INSERT INTO conversations (id, previous_id) VALUES (?, ?)", (selected, current))
        history = self.history(selected)
        assert history is not None
        return 200, history

    def stop(self, request_id: str) -> tuple[int, dict]:
        execution = None
        accepted = False
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT response, conversation_id FROM turns WHERE request_id = ?", (request_id,)).fetchone()
            if row and row[1] != self._current_id(db):
                return analysis_error("CONVERSATION_READ_ONLY")
            if row and row[0] is None:
                with self._active_lock:
                    active = self._active
                    if active and active[0] == request_id:
                        execution = active[1]
                        accepted = execution.request_stop()
        if execution:
            return _stop_receipt(request_id, execution.run_id, accepted)
        if row and row[0] is not None:
            return _stop_receipt(request_id, json.loads(row[0]).get("runId"), False)
        _logger.info("analysis.stop.handled requestId=%s runId=None status=404", request_id)
        return analysis_error("TURN_NOT_FOUND")

    def submit(self, conversation_id: str, request_id: str, question: str, execute: Analyze) -> tuple[int, dict]:
        execution_question, source_run_id = question, None
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if conversation_id != self._current_id(db):
                return analysis_error("CONVERSATION_READ_ONLY")
            previous = db.execute("SELECT question, http_status, response, conversation_id FROM turns WHERE request_id = ?",
                                  (request_id,)).fetchone()
            if previous:
                prior_question, status, response, prior_conversation = previous
                if prior_question != question or prior_conversation != conversation_id:
                    return analysis_error("REQUEST_ID_CONFLICT")
                if response is not None:
                    stored = json.loads(response)
                    stored.pop("execution", None)
                    return status, stored
                return 202, {"status": "pending", "requestId": request_id}
            if code := self._busy_error(db):
                return analysis_error(code)
            key = _question_key(question)
            if key in _PREVIOUS_MONTH_FOLLOW_UPS:
                source_run_id = _sales_source_run(db.execute(
                    """SELECT question, response FROM turns
                    WHERE conversation_id = ? ORDER BY sequence DESC LIMIT 1""", (conversation_id,)
                ).fetchone())
                execution_question = "上月销售额是多少？"
            if key in _UNSPECIFIED_FOLLOW_UPS or (key in _PREVIOUS_MONTH_FOLLOW_UPS and source_run_id is None):
                status, response = analysis_error("CLARIFY_FOLLOW_UP")
                db.execute("""INSERT INTO turns (conversation_id, request_id, question, http_status, response)
                    VALUES (?, ?, ?, ?, ?)""",
                    (conversation_id, request_id, question, status, json.dumps(response, ensure_ascii=False)))
                return status, response
            db.execute("INSERT INTO turns (conversation_id, request_id, question) VALUES (?, ?, ?)",
                       (conversation_id, request_id, question))

        execution = LiveExecution(follow_up_source_run_id=source_run_id)
        with self._active_lock:
            self._active = request_id, execution
        try:
            status, response = execute(execution_question, execution)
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

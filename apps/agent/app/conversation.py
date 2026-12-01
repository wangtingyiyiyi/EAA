from __future__ import annotations

import fcntl
import json
import os
import sqlite3
import stat
from collections.abc import Callable
from contextlib import closing
from pathlib import Path

from .analysis import analysis_error

Analyze = Callable[[str], tuple[int, dict]]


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
        return {"turns": [{"requestId": request_id, "question": question,
                           "response": json.loads(response) if response is not None else None}
                          for request_id, question, response in rows]}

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
                    return status, json.loads(response)
                return 202, {"status": "pending", "requestId": request_id}
            if db.execute("SELECT 1 FROM turns WHERE response IS NULL").fetchone():
                return analysis_error("ANALYSIS_BUSY")
            db.execute("INSERT INTO turns (request_id, question) VALUES (?, ?)", (request_id, question))

        try:
            status, response = execute(question)
        except Exception:
            status, response = analysis_error("ANALYSIS_FAILED")
        if response.get("error", {}).get("code") == "BUDGET_EXHAUSTED":
            response = {**response, "error": {**response["error"],
                        "message": "当前问答额度已用完，仍可查看已有结果。"}}
        with closing(self._connect()) as db, db:
            db.execute("UPDATE turns SET http_status = ?, response = ? WHERE request_id = ?",
                       (status, json.dumps(response, ensure_ascii=False), request_id))
        return status, response

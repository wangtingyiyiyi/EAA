import concurrent.futures
import sqlite3
from contextlib import closing
from threading import Event

import pytest

from app.analysis import analysis_error
from app.budget import (BudgetError, WEB_V1_DAILY_ALLOCATION, WEB_V1_DAILY_POLICY,
                        initial_ledger, validate_ledger)
from app.conversation import DailyConversation


def test_claim_is_exclusive_and_replay_preserves_stored_result(tmp_path):
    path = tmp_path / "conversation.sqlite3"
    conversation = DailyConversation(path)
    started, release = Event(), Event()
    result = analysis_error("BUDGET_EXHAUSTED")

    def run(_, _execution):
        started.set()
        assert release.wait(3)
        return result

    try:
        with concurrent.futures.ThreadPoolExecutor() as pool:
            first = pool.submit(conversation.submit, "a", "本月销售额", run)
            assert started.wait(3)
            try:
                with pytest.raises(BlockingIOError):
                    DailyConversation(path)
                assert conversation.history()["turns"][0]["response"] is None
                assert conversation.submit("a", "本月销售额", run)[0] == 202
                assert conversation.submit("a", "another question", run)[0] == 409
                assert conversation.submit("b", "本月销售额", run)[0] == 409
            finally:
                release.set()
            status, response = first.result()
        assert status == 429
        assert response["error"]["message"] == "当前问答额度已用完，仍可查看已有结果。"
        assert conversation.submit("a", "本月销售额", lambda _: pytest.fail("reran")) == (status, response)
    finally:
        conversation.close()


def test_recovers_an_interrupted_submission_without_running_it(tmp_path):
    path = tmp_path / "conversation.sqlite3"
    conversation = DailyConversation(path)
    try:
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("INSERT INTO turns (request_id, question) VALUES ('key', '本月销售额')")
    finally:
        conversation.close()
    reopened = DailyConversation(path)
    try:
        status, response = reopened.submit("key", "本月销售额", lambda _: pytest.fail("reran"))
        assert status == 503 and response["error"]["code"] == "ANALYSIS_INTERRUPTED"
        assert reopened.history()["turns"] == [{"requestId": "key", "question": "本月销售额", "response": response}]
    finally:
        reopened.close()


def test_daily_ledger_requires_a_distinct_policy_and_consistent_limits():
    doc = initial_ledger("daily")
    limits = {"model": 6, "tool": 3}
    doc.update(policyVersion=WEB_V1_DAILY_POLICY, approvalId="approved",
               totalLimits=limits, experimentAllocations={WEB_V1_DAILY_ALLOCATION: {"limits": dict(limits)}})
    assert validate_ledger(doc, "daily") is doc
    with pytest.raises(BudgetError):
        validate_ledger(doc, "other")
    doc["experimentAllocations"][WEB_V1_DAILY_ALLOCATION]["limits"]["tool"] = 4
    with pytest.raises(BudgetError):
        validate_ledger(doc, "daily")

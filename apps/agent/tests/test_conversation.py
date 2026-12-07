import concurrent.futures
import sqlite3
from contextlib import closing
from threading import Event

import pytest

from app.analysis import analysis_error
from app.budget import (BudgetError, WEB_V1_DAILY_ALLOCATION, WEB_V1_DAILY_POLICY,
                        initial_ledger, validate_ledger)
from app.conversation import DailyConversation


def _current_sales(_question, execution):
    return 200, {"status": "completed", "runId": execution.run_id, "result": {
        "analysisAsOf": "2026-11-15T12:00:00.000Z",
        "period": {"start": "2026-11-01T00:00:00+08:00", "endExclusive": "2026-11-15T20:00:00+08:00"},
    }}


def test_follow_up_uses_persisted_immediate_turn_and_replays_original_question(tmp_path):
    path = tmp_path / "conversation.sqlite3"
    conversation = DailyConversation(path)
    conversation_id = conversation.history()["conversationId"]
    _, first = conversation.submit(conversation_id, "one", "本月销售额是多少？", _current_sales)
    conversation.close()
    conversation = DailyConversation(path)
    question = "那上月呢？"

    def run(execution_question, execution):
        assert execution_question == "上月销售额是多少？"
        assert execution.follow_up_source_run_id == first["runId"]
        assert execution.run_id != first["runId"]
        return analysis_error("ANALYSIS_FAILED", execution.run_id)

    try:
        follow_up = conversation.submit(conversation_id, "two", question, run)
        assert follow_up[0] == 502
        assert conversation.history()["turns"][1]["question"] == question
        assert conversation.submit(conversation_id, "two", question, lambda *_: pytest.fail("replayed")) == follow_up
        assert conversation.submit(conversation_id, "two", "上月销售额是多少？", lambda *_: pytest.fail("replayed"))[0] == 409
    finally:
        conversation.close()


@pytest.mark.parametrize("intervening, follow_up", [
    (None, "那呢？"),
    ("本月销售额是多少？", "那上月呢？"),
    ("本月订单数是多少？", "那上月呢？"),
    ("上月销售额是多少？", "上个月呢？"),
])
def test_follow_up_clarifies_missing_time_or_incompatible_immediate_turn(tmp_path, intervening, follow_up):
    conversation = DailyConversation(tmp_path / "conversation.sqlite3")
    conversation_id = conversation.history()["conversationId"]
    try:
        conversation.submit(conversation_id, "old", "本月销售额是多少？", _current_sales)
        if intervening:
            execute = (lambda *_: analysis_error("ANALYSIS_CANCELLED")) if intervening.startswith("本月销售额") else _current_sales
            conversation.submit(conversation_id, "intervening", intervening, execute)
        never_run = lambda *_: pytest.fail("clarification started a Run")
        expected = analysis_error("CLARIFY_FOLLOW_UP")
        assert conversation.submit(conversation_id, "follow_up", follow_up, never_run) == expected
        assert conversation.submit(conversation_id, "follow_up", follow_up, never_run) == expected
        assert conversation.history()["turns"][-1]["response"] == expected[1]
    finally:
        conversation.close()


def test_claim_is_exclusive_and_replay_preserves_stored_result(tmp_path):
    path = tmp_path / "conversation.sqlite3"
    conversation = DailyConversation(path)
    conversation_id = conversation.history()["conversationId"]
    started, release = Event(), Event()
    result = analysis_error("BUDGET_EXHAUSTED")

    def run(_, _execution):
        started.set()
        assert release.wait(3)
        return result

    try:
        with concurrent.futures.ThreadPoolExecutor() as pool:
            first = pool.submit(conversation.submit, conversation_id, "a", "本月销售额", run)
            assert started.wait(3)
            try:
                with pytest.raises(BlockingIOError):
                    DailyConversation(path)
                history = conversation.history()
                assert history["turns"][0]["response"] is None and not history["canStartNew"]
                assert conversation.start_new(conversation_id)[1]["error"]["code"] == "ANALYSIS_BUSY"
                assert conversation.submit(conversation_id, "a", "本月销售额", run)[0] == 202
                assert conversation.submit(conversation_id, "a", "another question", run)[0] == 409
                assert conversation.submit(conversation_id, "b", "本月销售额", run)[0] == 409
            finally:
                release.set()
            status, response = first.result()
        assert status == 429
        assert response["error"]["message"] == "当前问答额度已用完，仍可查看已有结果。"
        assert conversation.submit(conversation_id, "a", "本月销售额", lambda *_: pytest.fail("reran")) == (status, response)
    finally:
        conversation.close()


def test_migrates_original_records_and_recovers_interrupted_submission(tmp_path):
    path = tmp_path / "conversation.sqlite3"
    previous_status, _ = analysis_error("CLARIFY_MONTH")
    previous_raw = '{"status":"error","runId":null,"error":{"code":"CLARIFY_MONTH","message":"已保存的原始回答"}}'
    path.touch(mode=0o600)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("""CREATE TABLE turns (sequence INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL,
            question TEXT NOT NULL, http_status INTEGER, response TEXT)""")
        db.execute("INSERT INTO turns (request_id, question, http_status, response) VALUES (?, ?, ?, ?)",
                   ("old", "销售额", previous_status, previous_raw))
        db.execute("INSERT INTO turns (request_id, question) VALUES ('key', '本月销售额')")
    reopened = DailyConversation(path)
    try:
        original_id = reopened.history()["conversationId"]
        status, response = reopened.submit(original_id, "key", "本月销售额", lambda *_: pytest.fail("reran"))
        assert status == 503 and response["error"]["code"] == "ANALYSIS_INTERRUPTED"
        history = reopened.history(original_id)
        assert history["isCurrent"] and history["canStartNew"]
        assert [turn["requestId"] for turn in history["turns"]] == ["old", "key"]
        assert history["turns"][1]["response"] == response
        with closing(sqlite3.connect(path)) as db:
            assert db.execute("SELECT response FROM turns WHERE request_id = 'old'").fetchone()[0] == previous_raw
    finally:
        reopened.close()
    reopened = DailyConversation(path)
    try:
        assert reopened.history() == history
    finally:
        reopened.close()


def test_start_is_idempotent_and_archives_previous_turns(tmp_path):
    path = tmp_path / "conversation.sqlite3"
    conversation = DailyConversation(path)
    original_id = conversation.history()["conversationId"]
    try:
        _, result = conversation.submit(original_id, "first", "销售额", lambda *_: analysis_error("CLARIFY_MONTH"))
        with concurrent.futures.ThreadPoolExecutor() as pool:
            starts = list(pool.map(conversation.start_new, [original_id] * 3))
        status, current = starts[0]
        assert status == 200 and current["isCurrent"] and current["canStartNew"] and current["turns"] == []
        assert all(entry == (status, current) for entry in starts)
        archived = conversation.history(original_id)
        assert not archived["isCurrent"] and not archived["canStartNew"]
        assert archived["turns"][0]["response"] == result
        assert conversation.history("unknown") is None
        assert conversation.stop("first")[1]["error"]["code"] == "CONVERSATION_READ_ONLY"
        assert conversation.submit(original_id, "next", "上月", lambda *_: pytest.fail("ran"))[1]["error"]["code"] == "CONVERSATION_READ_ONLY"
    finally:
        conversation.close()
    restarted = DailyConversation(path)
    try:
        assert restarted.history() == current
        assert restarted.history(original_id) == archived
    finally:
        restarted.close()


def test_unconfirmed_stop_blocks_new_conversation(tmp_path):
    conversation = DailyConversation(tmp_path / "conversation.sqlite3")
    original_id = conversation.history()["conversationId"]

    def unresolved(_, execution):
        execution.blocked = True
        return analysis_error("ANALYSIS_STOP_UNCONFIRMED", execution.run_id)

    try:
        conversation.submit(original_id, "first", "销售额", unresolved)
        assert not conversation.history()["canStartNew"]
        assert conversation.start_new(original_id)[1]["error"]["code"] == "ANALYSIS_STOP_UNCONFIRMED"
        assert conversation.history()["conversationId"] == original_id
    finally:
        conversation.close()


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

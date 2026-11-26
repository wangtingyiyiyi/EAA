from __future__ import annotations

import os
from pathlib import Path

import pytest

from app.supervisor import install_network_guard


@pytest.fixture(autouse=True)
def block_external_network(monkeypatch: pytest.MonkeyPatch) -> None:
    """Default tests must never reach model, gateway, or database endpoints."""
    monkeypatch.setenv("NO_PROXY", "*")
    monkeypatch.setenv("no_proxy", "*")
    monkeypatch.setenv("EAA_TEST_NETWORK_BLOCK", "1")
    install_network_guard()
    for name in ("DATABASE_URL", "TEST_DATABASE_URL"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def trusted_env(tmp_path: Path) -> dict[str, str]:
    root = tmp_path / "runtime"
    return {
        "DEEPSEEK_API_KEY": "model-test-sentinel",
        "DEEPSEEK_BASE_URL": "https://api.deepseek.com",
        "DEEPSEEK_MODEL": "deepseek-flash",
        "INTERNAL_TOOL_BASE_URL": "http://127.0.0.1:3001",
        "INTERNAL_TOOL_BEARER_TOKEN": "g" * 32,
        "AGENT_BUDGET_LEDGER_PATH": str(root / "budget" / "s01-a.json"),
        "AGENT_BUDGET_LOCK_PATH": str(root / "budget" / "s01-a.lock"),
        "AGENT_TRACE_DIR": str(root / "traces"),
        "AGENT_AUTHORIZATION_ID": "AGENT-S01-A-01-AUTH-001",
        "AGENT_ALLOCATION_ID": "engineer_e2e",
    }

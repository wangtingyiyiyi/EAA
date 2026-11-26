from __future__ import annotations

from pathlib import Path

import pytest

from app.config import ConfigError, load_config


def test_trusted_configuration_accepts_fixed_provider_and_loopback(trusted_env: dict[str, str]) -> None:
    config = load_config(trusted_env)
    assert config.model == "deepseek-flash"
    assert config.gateway_url == "http://127.0.0.1:3001/internal/tools/get_sales_metrics"
    assert config.model_timeout_seconds == 20
    assert config.tool_timeout_seconds == 14
    assert config.run_timeout_seconds == 60


@pytest.mark.parametrize("name", ["DEEPSEEK_API_KEY", "INTERNAL_TOOL_BEARER_TOKEN", "AGENT_AUTHORIZATION_ID"])
def test_missing_trusted_configuration_fails_closed(trusted_env: dict[str, str], name: str) -> None:
    trusted_env.pop(name)
    with pytest.raises(ConfigError):
        load_config(trusted_env)


@pytest.mark.parametrize("url", ["http://example.com:3001", "https://127.0.0.1:3001", "http://user@127.0.0.1:3001/path"])
def test_gateway_must_be_plain_loopback_base(trusted_env: dict[str, str], url: str) -> None:
    trusted_env["INTERNAL_TOOL_BASE_URL"] = url
    with pytest.raises(ConfigError):
        load_config(trusted_env)


def test_database_credentials_are_rejected_from_agent_environment(trusted_env: dict[str, str]) -> None:
    trusted_env["DATABASE_URL"] = "postgresql://sentinel"
    with pytest.raises(ConfigError):
        load_config(trusted_env)


def test_ledger_paths_must_share_the_configured_task_root(trusted_env: dict[str, str], tmp_path: Path) -> None:
    trusted_env["AGENT_BUDGET_LOCK_PATH"] = str(tmp_path / "elsewhere.lock")
    with pytest.raises(ConfigError):
        load_config(trusted_env)

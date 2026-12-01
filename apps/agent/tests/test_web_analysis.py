from fastapi.testclient import TestClient

from app.main import create_app

TOKEN = "x" * 32
HEADERS = {"Authorization": f"Bearer {TOKEN}"}


def test_web_run_requires_service_auth_and_exact_question():
    seen = []

    def execute(question):
        seen.append(question)
        return 429, {"status": "error", "error": {"code": "BUDGET_EXHAUSTED"}}

    client = TestClient(create_app(TOKEN, execute))
    route = "/internal/analysis/run"
    assert client.post(route, json={"question": "问题"}).status_code == 403
    assert client.post(route, headers=HEADERS, json={"question": "问题", "allocation": "qa"}).status_code == 400
    assert client.post(route, headers={**HEADERS, "Content-Type": "application/json"},
                       content='{"question":"a","question":"b"}').status_code == 400
    assert client.post(route, headers=HEADERS, json={"question": " "}).status_code == 400
    assert not seen
    assert client.post(route, headers=HEADERS, json={"question": "  问题  "}).status_code == 429
    assert seen == ["问题"]


def test_web_run_is_disabled_without_configured_service_token():
    def never(_):
        raise AssertionError("Disabled route must not run")

    client = TestClient(create_app("", never))
    assert client.get("/health").json() == {"service": "agent", "status": "ok"}
    assert client.post("/internal/analysis/run", json={"question": "问题"}).status_code == 503

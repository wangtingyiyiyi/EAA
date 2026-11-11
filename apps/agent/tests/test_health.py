from fastapi.testclient import TestClient

from app.main import app


def test_agent_health_contract():
    with TestClient(app) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"service": "agent", "status": "ok"}


def test_business_endpoint_is_not_implemented():
    with TestClient(app) as client:
        assert client.post("/analyze", json={"question": "sales"}).status_code == 404

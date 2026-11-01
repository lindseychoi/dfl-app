import pytest

from app import config, create_app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(config, "ML_API_KEY", "")
    return create_app().test_client()


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.get_json()["status"] == "ok"


def test_predict(client):
    response = client.post("/predict", json={"features": [1, 2, 3]})
    assert response.status_code == 200
    assert response.get_json() == {"prediction": 2.0}


def test_predict_rejects_empty_features(client):
    response = client.post("/predict", json={"features": []})
    assert response.status_code == 422
    assert response.get_json()["detail"][0]["loc"] == ["features"]


def test_predict_needs_api_key_when_set(client, monkeypatch):
    monkeypatch.setattr(config, "ML_API_KEY", "test-key")
    response = client.post("/predict", json={"features": [1]})
    assert response.status_code == 401
    assert response.get_json() == {"detail": "Invalid or missing API key"}
    response = client.post("/predict", json={"features": [1]}, headers={"X-API-Key": "test-key"})
    assert response.status_code == 200


def test_bad_json_is_a_json_error(client):
    response = client.post("/predict", data="not json", content_type="application/json")
    assert response.status_code == 400
    assert "detail" in response.get_json()


def test_unknown_route_is_a_json_error(client):
    response = client.get("/nope")
    assert response.status_code == 404
    assert "detail" in response.get_json()

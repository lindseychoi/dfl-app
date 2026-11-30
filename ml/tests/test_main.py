from app import config

# A sun-synchronous orbit with lots of debris around it, and Starlink's current shell
DEBRIS_BAND = {"perigee": 800, "apogee": 860, "inclination": 98.8, "period": 101.4}
STARLINK = {"perigee": 464, "apogee": 467, "inclination": 53.2, "period": 93.9}


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.get_json()["status"] == "ok"
    assert response.get_json()["modelVersion"] == "test"


def test_predict(client):
    response = client.post("/predict", json=STARLINK)
    assert response.status_code == 200
    body = response.get_json()
    assert body["isTrash"] is False
    assert 0.5 <= body["confidence"] <= 1
    assert body["modelVersion"] == "test"


def test_predict_rejects_bad_orbits(client):
    response = client.post("/predict", json={**STARLINK, "inclination": 200})
    assert response.status_code == 422
    assert response.get_json()["detail"][0]["loc"] == ["inclination"]
    response = client.post("/predict", json={**STARLINK, "apogee": 100})
    assert response.status_code == 422
    response = client.post("/predict", json={"perigee": 500})
    assert response.status_code == 422


def test_predict_batch(client):
    items = [{"noradId": 1, **STARLINK}, {"noradId": 2, **DEBRIS_BAND}]
    response = client.post("/predict/batch", json=items)
    assert response.status_code == 200
    body = response.get_json()
    assert body["modelVersion"] == "test"
    assert body["releaseId"] == "test"
    assert [p["noradId"] for p in body["predictions"]] == [1, 2]
    assert body["predictions"][0]["isTrash"] is False
    assert body["predictions"][1]["isTrash"] is True


def test_predict_batch_rejects_empty_and_bad_items(client):
    assert client.post("/predict/batch", json=[]).status_code == 422
    assert client.post("/predict/batch", json=[{"noradId": 0, **STARLINK}]).status_code == 422


def test_model_info_and_report(client, trained):
    assert client.get("/model/info").get_json() == {"modelVersion": "test", "releaseId": "test"}
    assert client.get("/model/report").get_json() == trained[1]


def test_no_model_is_a_503(make_client):
    client = make_client()
    assert client.get("/model/info").get_json() == {"modelVersion": None, "releaseId": None}
    response = client.post("/predict", json=STARLINK)
    assert response.status_code == 503
    assert response.get_json() == {"detail": "No model loaded"}


def test_predict_needs_api_key_when_set(client, monkeypatch):
    monkeypatch.setattr(config, "ML_API_KEY", "test-key")
    response = client.post("/predict", json=STARLINK)
    assert response.status_code == 401
    assert response.get_json() == {"detail": "Invalid or missing API key"}
    assert client.get("/model/info").status_code == 401
    response = client.post("/predict", json=STARLINK, headers={"X-API-Key": "test-key"})
    assert response.status_code == 200


def test_bad_json_is_a_json_error(client):
    response = client.post("/predict", data="not json", content_type="application/json")
    assert response.status_code == 400
    assert "detail" in response.get_json()


def test_unknown_route_is_a_json_error(client):
    response = client.get("/nope")
    assert response.status_code == 404
    assert "detail" in response.get_json()

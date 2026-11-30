import json

import joblib
import pytest
from sklearn.ensemble import RandomForestClassifier

from app import config
from app.services import predict as predict_service
from training.dataset import FEATURES, load_training_set


@pytest.fixture(scope="session")
def trained(tmp_path_factory):
    """A small forest on the real training rows, saved the way training/train.py saves the release, so the
    route tests don't depend on the committed model: (model file, report)."""
    data = load_training_set()
    model = RandomForestClassifier(n_estimators=20, max_depth=12, min_samples_leaf=5, random_state=42)
    model.fit(data[FEATURES], data["is_trash"])
    folder = tmp_path_factory.mktemp("models")
    joblib.dump({"model": model, "features": FEATURES, "modelVersion": "test", "threshold": 0.5},
                folder / "model.joblib", compress=3)
    report = {"modelVersion": "test", "metrics": {"balancedAccuracy": 0.9}}
    (folder / "report.json").write_text(json.dumps(report))
    return folder / "model.joblib", report


@pytest.fixture
def make_client(monkeypatch):
    """Builds a test client. With a model file the service loads it; without one it has no model."""
    monkeypatch.setattr(config, "ML_API_KEY", "")
    predict_service.unload()

    def make(model_file=None):
        from app import create_app
        return create_app(model_file).test_client()

    yield make
    predict_service.unload()


@pytest.fixture
def client(make_client, trained):
    return make_client(trained[0])

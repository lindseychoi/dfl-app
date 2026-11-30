import pytest

from app import config, training
from app.services import predict as predict_service


@pytest.fixture(scope="session")
def trained(tmp_path_factory):
    """One small model trained on the real snapshot, shared by every test: (model file, report)."""
    artifact, report = training.train(training.Settings(trees=50), version="test")
    model_file = tmp_path_factory.mktemp("models") / "model.joblib"
    training.save(artifact, report, model_file)
    return model_file, report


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

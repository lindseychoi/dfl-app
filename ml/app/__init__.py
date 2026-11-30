"""The ML service. The Express API calls it; the browser never does."""
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask

from app.errors import register_error_handlers
from app.routers import model, predict
from app.services import predict as predict_service
from app.config import MODELS_DIR

# The committed v1 release (training/train.py publishes it; plan.md §4)
MODEL_FILE = MODELS_DIR / "model.joblib"


def create_app(model_file: Path | None = MODEL_FILE) -> Flask:
    """Builds the Flask app. `flask --app app run` and gunicorn both find this factory.
    It loads the committed v1 model; pass model_file=None to start without one (tests)."""
    app = Flask(__name__)

    if model_file is not None:
        if Path(model_file).exists():
            predict_service.load(model_file)
            app.logger.info("Loaded model %s from %s", predict_service.version(), model_file)
        else:
            app.logger.warning("No model at %s. Train one with: make train", model_file)

    @app.get("/health")
    def health():
        return {
            "status": "ok",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "modelVersion": predict_service.version(),
        }

    # Every blueprint needs the shared API key (see security.py). Register new blueprints the same way.
    app.register_blueprint(predict.bp)
    app.register_blueprint(model.bp)

    register_error_handlers(app)
    return app

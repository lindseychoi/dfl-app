"""The ML service. The Express API calls it; the browser never does."""
from datetime import datetime, timezone

from flask import Flask

from app.errors import register_error_handlers
from app.routers import predict


def create_app() -> Flask:
    """Builds the Flask app. `flask --app app run` and gunicorn both find this factory."""
    app = Flask(__name__)

    @app.get("/health")
    def health():
        return {"status": "ok", "timestamp": datetime.now(timezone.utc).isoformat()}

    # Every blueprint needs the shared API key (see security.py). Register new blueprints the same way.
    app.register_blueprint(predict.bp)

    register_error_handlers(app)
    return app

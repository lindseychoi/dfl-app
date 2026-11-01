"""Only the Express API should call this service. It proves that by sending the shared ML_API_KEY."""
import secrets

from flask import abort, request

from app import config


def require_api_key() -> None:
    """Runs before every request to a blueprint that registers it. Answers 401 unless the
    X-API-Key header matches ML_API_KEY. Skipped when no key is set."""
    if not config.ML_API_KEY:
        return
    key = request.headers.get("X-API-Key")
    if key is None or not secrets.compare_digest(key, config.ML_API_KEY):
        abort(401, description="Invalid or missing API key")

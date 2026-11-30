"""Which model is in memory, and its report.json."""
from flask import Blueprint

from app.security import require_api_key
from app.services import predict as predict_service

bp = Blueprint("model", __name__)
bp.before_request(require_api_key)


@bp.get("/model/info")
def info():
    """{ modelVersion }, null when no model is loaded. Express compares it with the live version."""
    return predict_service.info()


@bp.get("/model/report")
def report():
    """The loaded model's report.json (the Findings page's numbers)."""
    return predict_service.report()

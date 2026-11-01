"""Maps URLs to the predict service, the same way backend routes map to controllers."""
from flask import Blueprint, request

from app.schemas import PredictRequest, PredictResponse
from app.security import require_api_key
from app.services import predict as predict_service

bp = Blueprint("predict", __name__)
bp.before_request(require_api_key)


@bp.post("/predict")
def predict():
    # get_json() answers 400 for a body that isn't JSON; model_validate raises a 422 (see errors.py)
    body = PredictRequest.model_validate(request.get_json())
    return PredictResponse(prediction=predict_service.predict(body.features)).model_dump()

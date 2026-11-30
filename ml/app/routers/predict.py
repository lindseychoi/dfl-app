"""Maps URLs to the predict service, the same way backend routes map to controllers."""
from flask import Blueprint, request

from app.schemas import BatchRequest, BatchResponse, BatchResult, Orbit, PredictResponse
from app.security import require_api_key
from app.services import predict as predict_service

bp = Blueprint("predict", __name__)
bp.before_request(require_api_key)


@bp.post("/predict")
def predict():
    """One orbit → { isTrash, confidence, modelVersion }. Used by the Categorize dialog."""
    # get_json() answers 400 for a body that isn't JSON; model_validate raises a 422 (see errors.py)
    orbit = Orbit.model_validate(request.get_json())
    [(is_trash, confidence)] = predict_service.predict([orbit.features()])
    return PredictResponse(isTrash=is_trash, confidence=confidence, modelVersion=predict_service.version()).model_dump()


@bp.post("/predict/batch")
def predict_batch():
    """Many objects at once, for Express's scoring job. The version and release come back so Express stores the one that scored."""
    items = BatchRequest.model_validate(request.get_json()).root
    results = predict_service.predict([item.features() for item in items])
    return BatchResponse(
        modelVersion=predict_service.version(),
        releaseId=predict_service.release(),
        predictions=[BatchResult(noradId=item.noradId, isTrash=t, confidence=c) for item, (t, c) in zip(items, results)],
    ).model_dump()

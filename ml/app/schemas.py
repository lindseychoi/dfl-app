"""Request and response shapes. Routes validate request bodies against these, and a mismatch becomes a 422 (see errors.py)."""
from pydantic import BaseModel, Field


class PredictRequest(BaseModel):
    features: list[float] = Field(min_length=1)


class PredictResponse(BaseModel):
    prediction: float

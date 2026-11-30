"""Request and response shapes. Routes validate request bodies against these, and a mismatch becomes a 422 (see errors.py)."""
from pydantic import BaseModel, Field, RootModel, model_validator

# Largest batch Express may send in one /predict/batch call (it sends ~1,000)
MAX_BATCH = 2_000


class Orbit(BaseModel):
    """The four model inputs, in the catalog's units."""
    perigee: float = Field(ge=0, description="km above the surface")
    apogee: float = Field(ge=0, description="km above the surface")
    inclination: float = Field(ge=0, le=180, description="degrees")
    period: float = Field(gt=0, description="minutes")

    @model_validator(mode="after")
    def apogee_not_below_perigee(self):
        if self.apogee < self.perigee:
            raise ValueError("apogee can't be below perigee")
        return self

    def features(self) -> dict[str, float]:
        return {"PERIGEE": self.perigee, "APOGEE": self.apogee, "INCLINATION": self.inclination, "PERIOD": self.period}


class PredictResponse(BaseModel):
    isTrash: bool
    confidence: float
    modelVersion: str


class BatchItem(Orbit):
    noradId: int = Field(gt=0)


class BatchRequest(RootModel[list[BatchItem]]):
    root: list[BatchItem] = Field(min_length=1, max_length=MAX_BATCH)


class BatchResult(BaseModel):
    noradId: int
    isTrash: bool
    confidence: float


class BatchResponse(BaseModel):
    modelVersion: str
    releaseId: str
    predictions: list[BatchResult]

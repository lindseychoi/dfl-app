"""The model in memory and its predictions.

create_app() loads the committed v1 (models/model.joblib, published by training/train.py) at startup, every time, so the service always has a
working model after a deploy or a restart (plan.md §4, "Training design"). Load only files we trained ourselves:
a joblib file is a pickle, which can run code when it's loaded.
"""
import json
from pathlib import Path

import joblib
import pandas as pd
from werkzeug.exceptions import ServiceUnavailable

_model = None
_features: list[str] = []
_version: str | None = None
# Identifies the exact trained release (training/train.py). Two releases can share a display version like v1.
_release: str | None = None
_report: dict | None = None


def load(model_file: Path) -> None:
    """Loads a model file and the report.json next to it. A missing file leaves the service without a model."""
    global _model, _features, _version, _release, _report
    artifact = joblib.load(model_file)
    report_file = Path(model_file).with_name("report.json")
    _model, _features, _version = artifact["model"], artifact["features"], artifact["modelVersion"]
    _release = artifact.get("releaseId") or _version
    if list(_model.classes_) != [0, 1]:
        raise ValueError(f"{model_file}: expected classes [0, 1] (not trash, trash), got {list(_model.classes_)}")
    _report = json.loads(report_file.read_text(encoding="utf-8")) if report_file.exists() else None


def unload() -> None:
    global _model, _features, _version, _release, _report
    _model, _features, _version, _release, _report = None, [], None, None, None


def info() -> dict:
    return {"modelVersion": _version, "releaseId": _release}


def report() -> dict:
    if _report is None:
        raise ServiceUnavailable("No model report loaded")
    return _report


def predict(rows: list[dict[str, float]]) -> list[tuple[bool, float]]:
    """(is trash, confidence) for each row of orbital values. Confidence is the probability of the answer given,
    so it's always at least 0.5. It's the forest's vote share, not a calibrated probability."""
    if _model is None:
        raise ServiceUnavailable("No model loaded")
    X = pd.DataFrame(rows, columns=_features)
    trash = _model.predict_proba(X)[:, 1]
    return [(bool(p >= 0.5), round(float(max(p, 1 - p)), 4)) for p in trash]


def version() -> str | None:
    return _version


def release() -> str | None:
    return _release

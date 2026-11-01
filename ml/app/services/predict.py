"""The model logic. Replace predict() with a real model.

A typical setup loads the trained model once, when the module is imported, and reuses it:

    import joblib
    from app.config import MODELS_DIR
    model = joblib.load(MODELS_DIR / "model.joblib")

    def predict(features):
        return float(model.predict([features])[0])
"""


def predict(features: list[float]) -> float:
    """Placeholder model: returns the average of the features."""
    return sum(features) / len(features)

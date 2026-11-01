"""Settings read from the environment (and ml/.env in development)."""
import os
from pathlib import Path

from dotenv import load_dotenv

ML_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ML_DIR / ".env")

# Shared with the Express API. Empty means no key check (local development only).
ML_API_KEY = os.getenv("ML_API_KEY", "")

# Where trained model files (e.g. .joblib, .pt) live.
MODELS_DIR = ML_DIR / "models"

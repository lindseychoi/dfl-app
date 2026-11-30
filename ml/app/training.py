"""Trains the TRASH / NOT TRASH model on the frozen SATCAT snapshot (plan.md §4, "Training design").

The command line (scripts/train.py) and, later, the Admin page both call train(), so the same settings
always give the same model. Training uses the same rows and labels as the app:
- only objects in Earth orbit (no decay date, orbit center EA) with all four orbital values
- labels from shared/trash-definition.json; unknowns are left out of training and predicted afterwards
- the test set is split by launch, so pieces of one breakup never land in both train and test
"""
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import io
import json
from pathlib import Path
from typing import Callable, Literal

import joblib
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import balanced_accuracy_score, confusion_matrix
from sklearn.model_selection import GroupShuffleSplit, train_test_split

from app.config import MODELS_DIR, ML_DIR

# The training data is always this file (plan.md §4). shared/ has to ship next to ml/.
SNAPSHOT = ML_DIR / "data" / "satcat-2026-11-03.csv"
TRASH_DEFINITION = ML_DIR.parent / "shared" / "trash-definition.json"
MODEL_FILE = MODELS_DIR / "model.joblib"
REPORT_FILE = MODELS_DIR / "report.json"

FEATURES = ["PERIGEE", "APOGEE", "INCLINATION", "PERIOD"]
COLUMNS = ["NORAD_CAT_ID", "OBJECT_NAME", "OBJECT_ID", "OBJECT_TYPE", "OPS_STATUS_CODE",
           "DECAY_DATE", "ORBIT_CENTER", *FEATURES]
SEED = 42
# How many unknowns report.json lists as the model's most confident trash
TOP_UNKNOWNS = 10
# joblib compression level: ~5.5 MB instead of ~25 MB, so a model fits in one Mongo document
COMPRESS = 3

Stage = Literal["loading", "splitting", "training", "evaluating", "done"]


@dataclass(frozen=True)
class Settings:
    """What a training run can change. The defaults are v1's."""
    starlink: Literal["include", "exclude"] = "include"
    blank_status: Literal["unknown", "trash"] = "unknown"
    trees: int = 200
    test_share: float = 0.2

    def __post_init__(self):
        if self.starlink not in ("include", "exclude"):
            raise ValueError("starlink must be 'include' or 'exclude'")
        if self.blank_status not in ("unknown", "trash"):
            raise ValueError("blank_status must be 'unknown' or 'trash'")
        if not 50 <= self.trees <= 500:
            raise ValueError("trees must be between 50 and 500")
        if not 0.1 <= self.test_share <= 0.3:
            raise ValueError("test_share must be between 0.1 and 0.3")


def load_definition(path=TRASH_DEFINITION):
    definition = json.loads(Path(path).read_text(encoding="utf-8"))
    for key in ("trashTypes", "deadPayloadStatus", "workingPayloadStatus"):
        if not isinstance(definition.get(key), list):
            raise ValueError(f"{path}: {key} must be a list")
    return definition


def label_for(definition, object_type, ops_status, blank_status="unknown"):
    """The catalog's label under the trash rule: 1 trash, 0 not trash, None unknown.
    The same rule as labelFor in backend/src/app/services/catalog.service.ts, except that
    blank_status="trash" labels payloads with a blank status as trash (a training setting)."""
    if object_type in definition["trashTypes"]:
        return 1
    if object_type != "PAY":
        return None
    if not ops_status:
        return 1 if blank_status == "trash" else None
    if ops_status in definition["deadPayloadStatus"]:
        return 1
    if ops_status in definition["workingPayloadStatus"]:
        return 0
    return None


def is_starlink(names):
    return names.str.startswith("STARLINK")


def read_catalog(path, definition, settings):
    """In-orbit rows with all four orbital values, labeled. Returns (labeled, unknown, counts)."""
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    df.columns = df.columns.str.strip().str.upper()
    missing = [c for c in COLUMNS if c not in df]
    if missing:
        raise ValueError(f"{path} is missing SATCAT columns: {missing}")
    for column in COLUMNS:
        df[column] = df[column].str.strip()
    counts = {"rows": len(df)}

    df = df[(df["DECAY_DATE"] == "") & (df["ORBIT_CENTER"] == "EA")].copy()
    counts["inOrbit"] = len(df)
    for feature in FEATURES:
        df[feature] = pd.to_numeric(df[feature], errors="coerce")
    df = df.dropna(subset=FEATURES)
    counts["withOrbitalValues"] = len(df)

    df["NORAD_CAT_ID"] = df["NORAD_CAT_ID"].astype(int)
    # 2002-009A → 2002-009: every piece from one launch or breakup shares it
    df["LAUNCH_GROUP"] = df["OBJECT_ID"].str.extract(r"^(\d{4}-\d{3})", expand=False)
    df["LAUNCH_GROUP"] = df["LAUNCH_GROUP"].fillna("norad-" + df["NORAD_CAT_ID"].astype(str))
    df["LABEL"] = [label_for(definition, t, s, settings.blank_status)
                   for t, s in zip(df["OBJECT_TYPE"], df["OPS_STATUS_CODE"])]

    unknown = df[df["LABEL"].isna()].copy()
    labeled = df[df["LABEL"].notna()].copy()
    labeled["LABEL"] = labeled["LABEL"].astype(int)
    # Starlink's share of the not-trash objects, before any are left out (Findings shows it)
    counts["starlinkNotTrash"] = int((is_starlink(labeled["OBJECT_NAME"]) & (labeled["LABEL"] == 0)).sum())
    if settings.starlink == "exclude":
        starlink = is_starlink(labeled["OBJECT_NAME"])
        counts["starlinkLeftOut"] = int(starlink.sum())
        labeled = labeled[~starlink]
    counts.update(labeled=len(labeled), trash=int(labeled["LABEL"].sum()),
                  notTrash=int((labeled["LABEL"] == 0).sum()), unknown=len(unknown))
    if labeled["LABEL"].nunique() != 2:
        raise ValueError("Need both trash and not-trash examples to train.")
    return labeled, unknown, counts


def make_model(settings):
    return RandomForestClassifier(n_estimators=settings.trees, random_state=SEED, class_weight="balanced", n_jobs=-1)


def kind_of(object_type, ops_status):
    """Which part of the trash rule a trash object falls under, for recall by kind."""
    return {"DEB": "debris", "R/B": "rocketBody"}.get(object_type, "deadPayload" if ops_status else "blankStatusPayload")


def train(settings=Settings(), version="v1", snapshot=SNAPSHOT, on_stage: Callable[[Stage], None] = lambda _: None):
    """Trains one model. Returns (artifact, report): the artifact is what save() writes, and report is report.json."""
    on_stage("loading")
    definition = load_definition()
    df, unknown, counts = read_catalog(snapshot, definition, settings)

    on_stage("splitting")
    splitter = GroupShuffleSplit(n_splits=1, test_size=settings.test_share, random_state=SEED)
    train_idx, test_idx = next(splitter.split(df, groups=df["LAUNCH_GROUP"]))
    train_df, test_df = df.iloc[train_idx], df.iloc[test_idx]
    if train_df["LABEL"].nunique() != 2 or test_df["LABEL"].nunique() != 2:
        raise ValueError("The split left one label out of train or test.")
    # GroupShuffleSplit's share counts launches, not rows
    counts.update(train=len(train_df), test=len(test_df), testLaunches=int(test_df["LAUNCH_GROUP"].nunique()))

    on_stage("training")
    model = make_model(settings).fit(train_df[FEATURES], train_df["LABEL"])
    baseline = DummyClassifier(strategy="most_frequent").fit(train_df[FEATURES], train_df["LABEL"])
    # The leaky comparison: a random split puts pieces of one breakup in both train and test
    rX_train, rX_test, ry_train, ry_test = train_test_split(
        df[FEATURES], df["LABEL"], test_size=settings.test_share, random_state=SEED, stratify=df["LABEL"])
    random_score = balanced_accuracy_score(ry_test, make_model(settings).fit(rX_train, ry_train).predict(rX_test))

    on_stage("evaluating")
    y_test = test_df["LABEL"]
    predictions = pd.Series(model.predict(test_df[FEATURES]), index=test_df.index)
    matrix = confusion_matrix(y_test, predictions, labels=[0, 1])
    tn, fp, fn, tp = (int(v) for v in matrix.ravel())

    # Scored on every run, whatever the Starlink setting: Starlink is 64% of the not-trash objects
    no_starlink = ~is_starlink(test_df["OBJECT_NAME"])
    no_starlink_score = balanced_accuracy_score(y_test[no_starlink], predictions[no_starlink])

    trash_test = test_df[y_test == 1]
    kinds = pd.Series([kind_of(t, s) for t, s in zip(trash_test["OBJECT_TYPE"], trash_test["OPS_STATUS_CODE"])],
                      index=trash_test.index)
    hits = predictions[trash_test.index] == 1
    recall_by_kind = {kind: round(float(hits[kinds == kind].mean()), 4) for kind in sorted(kinds.unique())}

    importances = dict(sorted(zip(FEATURES, model.feature_importances_.round(4).tolist()), key=lambda x: -x[1]))

    # The unknowns are what the model is for: predict them now
    unknown = unknown.assign(CONFIDENCE=model.predict_proba(unknown[FEATURES])[:, 1] if len(unknown) else [])
    predicted_trash = int((unknown["CONFIDENCE"] >= 0.5).sum())
    # Ties (many are 100%) go by NORAD ID, so the list is the same on every run
    most_confident = unknown.sort_values(["CONFIDENCE", "NORAD_CAT_ID"], ascending=[False, True]).head(TOP_UNKNOWNS)

    report = {
        "modelVersion": version,
        "trainedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "snapshot": {"source": "CelesTrak SATCAT", "file": Path(snapshot).name, "rows": counts["rows"]},
        "definition": definition.get("definition", ""),
        "features": FEATURES,
        "settings": asdict(settings),
        "split": f"{1 - settings.test_share:.0%}/{settings.test_share:.0%} grouped by launch",
        "counts": counts,
        "metrics": {
            "balancedAccuracy": round(balanced_accuracy_score(y_test, predictions), 4),
            "baselineBalancedAccuracy": round(balanced_accuracy_score(y_test, baseline.predict(test_df[FEATURES])), 4),
            "randomSplitBalancedAccuracy": round(random_score, 4),
            "noStarlinkBalancedAccuracy": round(no_starlink_score, 4),
            "trashRecall": round(tp / (tp + fn), 4) if tp + fn else 0,
            "notTrashRecall": round(tn / (tn + fp), 4) if tn + fp else 0,
            "trashPrecision": round(tp / (tp + fp), 4) if tp + fp else 0,
            "confusionMatrix": matrix.tolist(),
            "recallByKind": recall_by_kind,
        },
        "featureImportances": importances,
        "unknowns": {"count": len(unknown), "predictedTrash": predicted_trash},
        "mostConfidentTrash": [
            {"noradId": int(r.NORAD_CAT_ID), "name": r.OBJECT_NAME, "confidence": round(float(r.CONFIDENCE), 4)}
            for r in most_confident.itertuples()
        ],
    }
    artifact = {"model": model, "features": FEATURES, "modelVersion": version}
    on_stage("done")
    return artifact, report


def dump(artifact) -> bytes:
    """The artifact as compressed joblib bytes: what gets saved to disk or handed to Express."""
    buffer = io.BytesIO()
    joblib.dump(artifact, buffer, compress=COMPRESS)
    return buffer.getvalue()


def save(artifact, report, model_file=MODEL_FILE):
    """Writes the model and report.json next to it."""
    model_file = Path(model_file)
    model_file.parent.mkdir(parents=True, exist_ok=True)
    model_file.write_bytes(dump(artifact))
    model_file.with_name("report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

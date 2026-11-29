#!/usr/bin/env python3
"""Train and use the TRASH / NOT TRASH categorizer on a CelesTrak SATCAT snapshot.

Install: pip install pandas scikit-learn joblib
Train:   python space_debris_categorizer.py train --csv ml/data/satcat-2026-11-03.csv
Predict: python space_debris_categorizer.py predict --perigee 500 --apogee 520 --inclination 98 --period 95

Training uses the same rows and labels as the app (plan.md §4):
- only objects in Earth orbit (no decay date, orbit center EA) with all four orbital values
- labels from shared/trash-definition.json; unknowns are left out of training and predicted afterwards
- the test set is split by launch, so pieces of one breakup never land in both train and test

It writes the model and report.json (which drives the Findings page) to ml/models/ by default.

This is an educational categorization model, not an operational debris-identification system.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

import joblib
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import balanced_accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import GroupShuffleSplit, train_test_split

REPO = Path(__file__).resolve().parent
TRASH_DEFINITION = REPO / "shared" / "trash-definition.json"
MODELS_DIR = REPO / "ml" / "models"

FEATURES = ["PERIGEE", "APOGEE", "INCLINATION", "PERIOD"]
COLUMNS = ["NORAD_CAT_ID", "OBJECT_NAME", "OBJECT_ID", "OBJECT_TYPE", "OPS_STATUS_CODE",
           "DECAY_DATE", "ORBIT_CENTER", *FEATURES]
TEST_SHARE = 0.2
SEED = 42
# How many unknowns to list in report.json as the model's most confident trash
TOP_UNKNOWNS = 10


def load_definition():
    definition = json.loads(TRASH_DEFINITION.read_text(encoding="utf-8"))
    for key in ("trashTypes", "deadPayloadStatus", "workingPayloadStatus"):
        if not isinstance(definition.get(key), list):
            raise ValueError(f"{TRASH_DEFINITION}: {key} must be a list")
    return definition


def label_for(definition, object_type, ops_status):
    """The catalog's label under the trash rule: 1 trash, 0 not trash, None unknown.
    The same rule as labelFor in backend/src/app/services/catalog.service.ts."""
    if object_type in definition["trashTypes"]:
        return 1
    if object_type != "PAY" or not ops_status:
        return None
    if ops_status in definition["deadPayloadStatus"]:
        return 1
    if ops_status in definition["workingPayloadStatus"]:
        return 0
    return None


def kind_of(row):
    """Which part of the trash rule a trash object falls under, for recall by kind."""
    return {"DEB": "debris", "R/B": "rocketBody"}.get(row["OBJECT_TYPE"], "deadPayload")


def read_catalog(path, definition):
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
    df["LABEL"] = [label_for(definition, t, s) for t, s in zip(df["OBJECT_TYPE"], df["OPS_STATUS_CODE"])]

    unknown = df[df["LABEL"].isna()].copy()
    labeled = df[df["LABEL"].notna()].copy()
    labeled["LABEL"] = labeled["LABEL"].astype(int)
    counts.update(labeled=len(labeled), trash=int(labeled["LABEL"].sum()),
                  notTrash=int((labeled["LABEL"] == 0).sum()), unknown=len(unknown))
    if labeled["LABEL"].nunique() != 2:
        raise ValueError("Need both trash and not-trash examples to train.")
    return labeled, unknown, counts


def make_model():
    return RandomForestClassifier(n_estimators=200, random_state=SEED, class_weight="balanced", n_jobs=-1)


def grouped_split(df):
    """80/20 by launch group. GroupShuffleSplit's share counts groups, not rows, so the row share is reported too."""
    splitter = GroupShuffleSplit(n_splits=1, test_size=TEST_SHARE, random_state=SEED)
    train_idx, test_idx = next(splitter.split(df, groups=df["LAUNCH_GROUP"]))
    return df.iloc[train_idx], df.iloc[test_idx]


def train(args):
    definition = load_definition()
    df, unknown, counts = read_catalog(args.csv, definition)
    print(f"File: {args.csv} ({counts['rows']:,} rows)")
    print(f"In Earth orbit: {counts['inOrbit']:,} | with all four orbital values: {counts['withOrbitalValues']:,}")
    print(f"Trained on: {counts['labeled']:,} (trash {counts['trash']:,}, not trash {counts['notTrash']:,}) "
          f"| unknown, left out: {counts['unknown']:,}")

    train_df, test_df = grouped_split(df)
    if train_df["LABEL"].nunique() != 2 or test_df["LABEL"].nunique() != 2:
        raise ValueError("The split left one label out of train or test.")
    X_train, y_train = train_df[FEATURES], train_df["LABEL"]
    X_test, y_test = test_df[FEATURES], test_df["LABEL"]
    print(f"Split by launch: {len(train_df):,} train / {len(test_df):,} test "
          f"({len(test_df) / len(df):.0%} of rows, {test_df['LAUNCH_GROUP'].nunique():,} launches in test)")

    baseline = DummyClassifier(strategy="most_frequent").fit(X_train, y_train)
    model = make_model().fit(X_train, y_train)
    predictions = model.predict(X_test)
    baseline_score = balanced_accuracy_score(y_test, baseline.predict(X_test))
    score = balanced_accuracy_score(y_test, predictions)

    # The leaky comparison: a random split puts pieces of one breakup in both train and test
    rX_train, rX_test, ry_train, ry_test = train_test_split(
        df[FEATURES], df["LABEL"], test_size=TEST_SHARE, random_state=SEED, stratify=df["LABEL"])
    random_score = balanced_accuracy_score(ry_test, make_model().fit(rX_train, ry_train).predict(rX_test))

    print(f"\nBaseline balanced accuracy (always the most common label): {baseline_score:.3f}")
    print(f"Model balanced accuracy, split by launch:                  {score:.3f}")
    print(f"Model balanced accuracy, random split (leaky, for comparison): {random_score:.3f}")
    print("\nCategorization report (1 = trash):")
    print(classification_report(y_test, predictions, labels=[0, 1], target_names=["Not trash", "Trash"], zero_division=0))
    matrix = confusion_matrix(y_test, predictions, labels=[0, 1])
    print("Confusion matrix (rows = catalog label, columns = prediction; not trash, then trash):")
    print(matrix)

    trash_test = test_df[test_df["LABEL"] == 1]
    trash_hits = pd.Series(predictions, index=test_df.index)[trash_test.index] == 1
    recall_by_kind = {kind: round(float(trash_hits[trash_test.apply(kind_of, axis=1) == kind].mean()), 4)
                      for kind in ("debris", "rocketBody", "deadPayload")}
    print(f"Trash recall by kind: {recall_by_kind}")

    importances = dict(sorted(zip(FEATURES, model.feature_importances_.round(4).tolist()), key=lambda x: -x[1]))
    print(f"Feature importances (not causal explanations): {importances}")

    # The unknowns are what the model is for: predict them now
    unknown_proba = model.predict_proba(unknown[FEATURES])[:, 1] if len(unknown) else []
    unknown = unknown.assign(CONFIDENCE=unknown_proba)
    # Ties (many are 100%) go by NORAD ID, so the list is the same on every run
    most_confident = unknown.sort_values(["CONFIDENCE", "NORAD_CAT_ID"], ascending=[False, True]).head(TOP_UNKNOWNS)
    print(f"Unknowns predicted trash: {int((unknown['CONFIDENCE'] >= 0.5).sum()):,} of {len(unknown):,}")

    tn, fp, fn, tp = matrix.ravel()
    report = {
        "modelVersion": args.version,
        "trainedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "snapshot": {"source": "CelesTrak SATCAT", "file": Path(args.csv).name, "rows": counts["rows"]},
        "definition": definition.get("definition", ""),
        "features": FEATURES,
        "split": f"{1 - TEST_SHARE:.0%}/{TEST_SHARE:.0%} grouped by launch",
        "counts": counts,
        "metrics": {
            "balancedAccuracy": round(score, 4),
            "baselineBalancedAccuracy": round(baseline_score, 4),
            "randomSplitBalancedAccuracy": round(random_score, 4),
            "trashRecall": round(tp / (tp + fn), 4) if tp + fn else 0,
            "notTrashRecall": round(tn / (tn + fp), 4) if tn + fp else 0,
            "trashPrecision": round(tp / (tp + fp), 4) if tp + fp else 0,
            "confusionMatrix": matrix.tolist(),
            "recallByKind": recall_by_kind,
        },
        "featureImportances": importances,
        "unknowns": {"count": len(unknown), "predictedTrash": int((unknown["CONFIDENCE"] >= 0.5).sum())},
        "mostConfidentTrash": [
            {"noradId": int(r.NORAD_CAT_ID), "name": r.OBJECT_NAME, "confidence": round(float(r.CONFIDENCE), 4)}
            for r in most_confident.itertuples()
        ],
    }

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model, "features": FEATURES, "modelVersion": args.version}, output)
    report_path = output.with_name("report.json")
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"\nSaved the model to {output} and the report to {report_path}")


def predict(args):
    artifact = joblib.load(args.model)  # Load only files you created or trust.
    if args.perigee < 0 or args.apogee < args.perigee or not 0 <= args.inclination <= 180 or args.period <= 0:
        raise ValueError("Invalid orbital inputs: require 0 <= perigee <= apogee, 0 <= inclination <= 180, period > 0.")
    values = {"PERIGEE": args.perigee, "APOGEE": args.apogee, "INCLINATION": args.inclination, "PERIOD": args.period}
    X = pd.DataFrame([values], columns=artifact["features"])
    probability = artifact["model"].predict_proba(X)[0, 1]
    print(f"Prediction: {'TRASH' if probability >= 0.5 else 'NOT TRASH'}")
    print(f"Model-estimated trash probability: {probability:.1%} (not calibrated)")


def main():
    parser = argparse.ArgumentParser(description="SATCAT trash / not trash categorizer")
    sub = parser.add_subparsers(dest="command", required=True)
    training = sub.add_parser("train")
    training.add_argument("--csv", required=True, help="Path to a CelesTrak SATCAT CSV")
    training.add_argument("--output", default=str(MODELS_DIR / "model.joblib"),
                          help="Model file; report.json is written next to it")
    training.add_argument("--version", default="v1", help="Model version stored in the model and report.json")
    prediction = sub.add_parser("predict")
    prediction.add_argument("--model", default=str(MODELS_DIR / "model.joblib"))
    for name in ("perigee", "apogee", "inclination", "period"):
        prediction.add_argument(f"--{name}", type=float, required=True)
    args = parser.parse_args()
    try:
        if args.command == "train":
            train(args)
        else:
            predict(args)
    except (ValueError, FileNotFoundError, KeyError) as exc:
        parser.exit(1, f"Error: {exc}\n")


if __name__ == "__main__":
    main()

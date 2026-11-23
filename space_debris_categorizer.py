#!/usr/bin/env python3
"""Train and use a binary SATCAT orbital-debris categorizer.

Install: pip install pandas scikit-learn joblib
Train:   python space_debris_categorizer.py train --csv satcat.csv
Predict: python space_debris_categorizer.py predict --model debris_model.joblib --perigee 500 --apogee 520 --inclination 98 --period 95

This is an educational categorization model, not an operational debris-identification system.
"""
import argparse
from pathlib import Path
import sys

import joblib
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import classification_report, confusion_matrix, balanced_accuracy_score
from sklearn.model_selection import train_test_split, GroupShuffleSplit
from sklearn.pipeline import Pipeline

FEATURES = ["PERIGEE", "APOGEE", "INCLINATION", "PERIOD"]


def read_catalog(path):
    df = pd.read_csv(path, low_memory=False)
    df.columns = df.columns.str.strip().str.upper()
    # SATCAT sources may use OBJECT_TYPE (Space-Track) or OBJECT_TYPE (CelesTrak).
    if "OBJECT_TYPE" not in df:
        raise ValueError("CSV needs OBJECT_TYPE with values such as DEBRIS, PAYLOAD, ROCKET BODY (or DEB, PAY, R/B).")
    missing = [col for col in FEATURES if col not in df]
    if missing:
        raise ValueError(f"Missing columns: {missing}. Export SATCAT with orbital columns or join GP data first.")
    raw = df["OBJECT_TYPE"].astype("string").str.strip().str.upper()
    labels = {
        "DEBRIS": 1, "DEB": 1, "D": 1,
        "PAYLOAD": 0, "PAY": 0, "P": 0,
        "ROCKET BODY": 0, "ROCKET_BODY": 0, "R/B": 0, "R": 0,
    }
    y = raw.map(labels)
    df = df.loc[y.notna()].copy()
    df["IS_DEBRIS"] = y[y.notna()].astype(int)
    for feature in FEATURES:
        df[feature] = pd.to_numeric(df[feature], errors="coerce")
    # Drop records lacking all measurements and obviously invalid orbital values.
    df = df.dropna(subset=FEATURES, how="all")
    df = df.loc[(df["PERIGEE"].isna() | df["PERIGEE"].ge(0)) &
                (df["APOGEE"].isna() | df["APOGEE"].ge(0)) &
                (df["INCLINATION"].isna() | df["INCLINATION"].between(0, 180)) &
                (df["PERIOD"].isna() | df["PERIOD"].gt(0))]
    if len(df) < 30 or df["IS_DEBRIS"].nunique() != 2:
        raise ValueError("Need at least 30 usable rows and examples of both debris and non-debris.")
    return df


def make_model():
    return Pipeline([
        ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
        ("categorizer", RandomForestClassifier(n_estimators=200, random_state=42,
                                                class_weight="balanced", n_jobs=-1)),
    ])


def train(args):
    df = read_catalog(args.csv)
    X, y = df[FEATURES], df["IS_DEBRIS"]
    # Group by object ID if repeated observations are included, preventing train/test leakage.
    id_col = next((c for c in ("NORAD_CAT_ID", "NORAD_CATID", "CATALOG_NUMBER") if c in df.columns), None)
    if id_col and df[id_col].duplicated().any():
        splitter = GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=42)
        train_idx, test_idx = next(splitter.split(X, y, groups=df[id_col].fillna(df.index.to_series().astype(str))))
        X_train, X_test = X.iloc[train_idx], X.iloc[test_idx]
        y_train, y_test = y.iloc[train_idx], y.iloc[test_idx]
    else:
        X_train, X_test, y_train, y_test = train_test_split(
            X, y, test_size=0.2, random_state=42, stratify=y)
    if y_train.nunique() != 2 or y_test.nunique() != 2:
        raise ValueError("Train/test split lacks one class. Supply more diverse records.")
    baseline = DummyClassifier(strategy="most_frequent").fit(X_train, y_train)
    model = make_model().fit(X_train, y_train)
    print(f"Records: {len(df)} | Debris: {int(y.sum())} | Non-debris: {int((1-y).sum())}")
    print(f"Baseline balanced accuracy: {balanced_accuracy_score(y_test, baseline.predict(X_test)):.3f}")
    predictions = model.predict(X_test)
    print(f"Model balanced accuracy: {balanced_accuracy_score(y_test, predictions):.3f}")
    print("\nClassification report (1=debris):")
    print(classification_report(y_test, predictions, labels=[0, 1], target_names=["Not debris", "Debris"], zero_division=0))
    print("Confusion matrix (rows=actual, columns=predicted; 0 then 1):")
    print(confusion_matrix(y_test, predictions, labels=[0, 1]))
    print("\nFeature importances (not causal explanations):")
    importances = model.named_steps["categorizer"].feature_importances_
    names = model.named_steps["imputer"].get_feature_names_out(FEATURES)
    for name, importance in sorted(zip(names, importances), key=lambda x: -x[1]):
        print(f"  {name}: {importance:.3f}")
    joblib.dump({"model": model, "features": FEATURES}, args.output)
    print(f"\nSaved model to: {args.output}")


def predict(args):
    artifact = joblib.load(args.model)  # Load only files you created or trust.
    values = {"PERIGEE": args.perigee, "APOGEE": args.apogee,
              "INCLINATION": args.inclination, "PERIOD": args.period}
    if args.perigee < 0 or args.apogee < args.perigee or not 0 <= args.inclination <= 180 or args.period <= 0:
        raise ValueError("Invalid orbital inputs: require 0 <= perigee <= apogee, 0 <= inclination <= 180, period > 0.")
    X = pd.DataFrame([values], columns=artifact["features"])
    probability = artifact["model"].predict_proba(X)[0, 1]
    print(f"Prediction: {'YES — likely debris' if probability >= 0.5 else 'NO — likely not debris'}")
    print(f"Model-estimated debris probability: {probability:.1%} (not calibrated)")


def main():
    parser = argparse.ArgumentParser(description="SATCAT debris yes/no categorizer")
    sub = parser.add_subparsers(dest="command", required=True)
    training = sub.add_parser("train")
    training.add_argument("--csv", required=True, help="Path to SATCAT CSV")
    training.add_argument("--output", default="debris_model.joblib")
    prediction = sub.add_parser("predict")
    prediction.add_argument("--model", default="debris_model.joblib")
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

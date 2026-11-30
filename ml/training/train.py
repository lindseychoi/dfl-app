"""Train and evaluate the Is It Trash models, and publish the release the app and the model report use.

Run from ml/:  python -m training.train   (or `make train` from the repo root)

Publishes (see training/release.py; a failed run leaves the previous release untouched):
  models/model.joblib                the random forest: the deployment candidate for the Flask service
  models/logistic_regression.joblib  comparison model
  models/naive_bayes.joblib          comparison model
  models/report.json                 metrics for the Findings page and the model report (training/report_schema.json)
  models/manifest.json               release ID, input/code digests, environment, artifact digests
  ../resources/figures/04-08_*.png   figures for the model report (not part of the release)

Evaluation protocol (the same for every model):
  1. Hold out 20% of launch groups as the test set, used once at the end. Pieces of one launch or breakup
     share orbits, so splitting rows at random puts near-duplicates on both sides.
  2. On the other 80%: 5-fold cross-validation grouped by launch to compare models. The forest's is nested:
     each outer fold tunes its own forest, so its score doesn't reuse the folds that picked its settings.
     A 5-fold random split of the same rows is reported alongside for comparison.
  3. Fit each model on the 80% and score it on the test set: overall, without Starlink, without Fengyun-1C,
     by kind, and with each launch weighted equally within its class.
  4. Sensitivity check for the forest: train on launches before the snapshot's latest launch year, score
     that year's launches.
Scores are per object unless named otherwise. A score that needs a class the slice doesn't have is null.
"""
import argparse
import hashlib
import importlib.metadata
import json
import math
import os
import platform
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import joblib
import jsonschema
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, confusion_matrix, roc_auc_score
from sklearn.model_selection import GridSearchCV, StratifiedGroupKFold, StratifiedKFold
from sklearn.naive_bayes import GaussianNB
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler

from training import figures, release
from training.dataset import (DEFINITION_PATH, FEATURES, KINDS, REPO, SNAPSHOT_PATH, UNKNOWN_REASONS,
                              load_definition, load_training_set, load_unknowns, population_summary,
                              unknown_reason)

SEED = 42
FENGYUN_1C = "1999-025"  # the largest launch group: 2,315 pieces (2,313 debris) of one 2007 breakup
MODEL_VERSION = "v1"  # display name; releaseId identifies the exact release
SCHEMA_VERSION = 1
N_FOLDS = 5
THRESHOLD = 0.5  # trash when P(trash) >= 0.5
MODELS_DIR = REPO / "ml" / "models"
FIGURES_DIR = REPO / "resources" / "figures"
SCHEMA_PATH = Path(__file__).with_name("report_schema.json")

# Perigee, apogee and period span orders of magnitude (see the EDA box plots), so the linear and Naive Bayes
# models see their logs.
SKEWED = ["PERIGEE", "APOGEE", "PERIOD"]
RF_TREES = 300
RF_GRID = {"max_depth": [None, 20, 12], "min_samples_leaf": [1, 5, 20]}

KIND_KEYS = {"debris": "debris", "rocket body": "rocketBody", "dead payload": "deadPayload",
             "working payload": "workingPayload"}
METRICS = ["balancedAccuracy", "trashRecall", "notTrashRecall", "trashPrecision", "rocAuc", "prAuc", "brierScore"]
GEO_ALTITUDE_KM = 35_786


# ---- Models -------------------------------------------------------------------------------------------------

def log_scaled(drop_period=False):
    """Log of perigee, apogee and period, inclination as is. Every model takes the same four columns, so the
    API contract doesn't change; the no-period variant drops PERIOD here."""
    logged = [f for f in SKEWED if not (drop_period and f == "PERIOD")]
    return ColumnTransformer(
        [("log", FunctionTransformer(np.log1p, feature_names_out="one-to-one"), logged),
         ("keep", "passthrough", ["INCLINATION"])],
        remainder="drop")


def naive_bayes(drop_period=False):
    """Gaussian Naive Bayes. Period is set by perigee and apogee (Kepler's third law), so keeping it breaks
    Naive Bayes's independence assumption; the variant without it tests that."""
    return Pipeline([("prep", log_scaled(drop_period)), ("model", GaussianNB())])


def logistic_regression():
    """A linear boundary on the standardized log-scaled features, with balanced class weights."""
    return Pipeline([("prep", log_scaled()), ("scale", StandardScaler()),
                     ("model", LogisticRegression(class_weight="balanced", max_iter=1000))])


def random_forest(**params):
    return RandomForestClassifier(n_estimators=RF_TREES, class_weight="balanced", random_state=SEED, n_jobs=-1,
                                  **params)


def candidate_models(rf_params):
    """Display name and an unfitted estimator for each model, in the order the report lists them."""
    return {
        "baseline": ("Baseline (most frequent)", DummyClassifier(strategy="most_frequent")),
        "naive_bayes": ("Naive Bayes", naive_bayes()),
        "naive_bayes_no_period": ("Naive Bayes, no period", naive_bayes(drop_period=True)),
        "logistic_regression": ("Logistic regression", logistic_regression()),
        "random_forest": ("Random forest", random_forest(**rf_params)),
    }


# ---- Splits and scoring -------------------------------------------------------------------------------------

def grouped_folds():
    return StratifiedGroupKFold(n_splits=N_FOLDS, shuffle=True, random_state=SEED)


def split_by_launch(data):
    """Row positions of the training and test sets: one fold of five, so about 20% of launch groups are held
    out, stratified so both sides keep about the same trash share. No launch group is on both sides."""
    return next(grouped_folds().split(data[FEATURES], data["is_trash"], groups=data["launch_group"]))


def launch_weighted(y_true, y_pred, groups):
    """Recall with every launch weighted equally within its class (the mean of per-launch recalls), and their
    average. Answers "how does it do on a typical launch?" rather than "on a typical object?"."""
    frame = pd.DataFrame({"y": y_true, "correct": y_true == y_pred, "group": np.asarray(groups)})
    per_launch = frame.groupby(["y", "group"])["correct"].mean()
    recall = per_launch.groupby(level="y").mean()
    launches = per_launch.groupby(level="y").size()
    trash, not_trash = recall.get(1), recall.get(0)
    return {
        "balancedAccuracy": (trash + not_trash) / 2 if trash is not None and not_trash is not None else None,
        "trashRecall": trash, "notTrashRecall": not_trash,
        "launches": {"notTrash": int(launches.get(0, 0)), "trash": int(launches.get(1, 0))},
    }


def scores(y_true, p_trash, groups=None):
    """Scores for one set of predictions. Each score is null when the slice lacks what it needs (a class,
    or any predicted trash), so a one-class slice can't look like perfect discrimination."""
    y_true = np.asarray(y_true).astype(int)
    p_trash = np.asarray(p_trash, dtype=float)
    y_pred = (p_trash >= THRESHOLD).astype(int)
    n_trash, n_not = int((y_true == 1).sum()), int((y_true == 0).sum())
    both = n_trash > 0 and n_not > 0
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel() if len(y_true) else (0, 0, 0, 0)
    trash_recall = tp / n_trash if n_trash else None
    not_trash_recall = tn / n_not if n_not else None
    result = {
        "rows": len(y_true),
        "support": {"notTrash": n_not, "trash": n_trash},
        "balancedAccuracy": (trash_recall + not_trash_recall) / 2 if both else None,
        "trashRecall": trash_recall,
        "notTrashRecall": not_trash_recall,
        "trashPrecision": tp / (tp + fp) if tp + fp else None,
        "rocAuc": roc_auc_score(y_true, p_trash) if both else None,
        "prAuc": average_precision_score(y_true, p_trash) if both else None,
        "brierScore": brier_score_loss(y_true, p_trash) if len(y_true) else None,
        # rows = actual (not trash, trash), columns = predicted (not trash, trash)
        "confusionMatrix": [[int(tn), int(fp)], [int(fn), int(tp)]],
    }
    if groups is not None and len(y_true):
        result["launchWeighted"] = launch_weighted(y_true, y_pred, groups)
    return result


def p_trash(model, X):
    return model.predict_proba(X)[:, list(model.classes_).index(1)]


def summarize(folds):
    """Mean and standard deviation of each score across folds (folds where a score is null are skipped)."""
    result = {}
    for key in METRICS:
        values = [f[key] for f in folds if f[key] is not None]
        result[key] = {"mean": float(np.mean(values)), "std": float(np.std(values)), "folds": len(values)} \
            if values else None
    return result


def cross_validate(model, data, cv, groups=None):
    X, y = data[FEATURES], data["is_trash"]
    folds = []
    for train_idx, val_idx in cv.split(X, y, groups):
        fitted = clone(model).fit(X.iloc[train_idx], y.iloc[train_idx])
        folds.append(scores(y.iloc[val_idx], p_trash(fitted, X.iloc[val_idx])))
    return summarize(folds)


def tune_forest(train):
    """Grid search over tree depth and leaf size with grouped CV. Picks the simplest setting whose mean
    balanced accuracy is within one standard error of the best (smaller files, less overfitting)."""
    search = GridSearchCV(random_forest(), RF_GRID, scoring="balanced_accuracy", cv=grouped_folds(), refit=False)
    search.fit(train[FEATURES], train["is_trash"], groups=train["launch_group"])
    results = pd.DataFrame({
        "params": search.cv_results_["params"],
        "mean": search.cv_results_["mean_test_score"],
        "std": search.cv_results_["std_test_score"],
    })
    best = results.loc[results["mean"].idxmax()]
    cutoff = best["mean"] - best["std"] / math.sqrt(N_FOLDS)
    close = results[results["mean"] >= cutoff].copy()
    close["leaf"] = close["params"].map(lambda p: p["min_samples_leaf"])
    close["depth"] = close["params"].map(lambda p: p["max_depth"] or math.inf)
    chosen = close.sort_values(["leaf", "depth"], ascending=[False, True]).iloc[0]["params"]
    return chosen, [
        {"params": r.params, "balancedAccuracy": {"mean": r.mean, "std": r.std}} for r in results.itertuples()
    ], {"bestMean": float(best["mean"]), "cutoff": float(cutoff)}


def nested_forest_cv(train):
    """Grouped CV for the forest where each outer fold runs the whole tuning search on its own training part,
    so the score isn't measured on the folds that chose the settings."""
    X, y = train[FEATURES], train["is_trash"]
    folds, chosen = [], []
    for train_idx, val_idx in grouped_folds().split(X, y, train["launch_group"]):
        params, _, _ = tune_forest(train.iloc[train_idx])
        model = random_forest(**params).fit(X.iloc[train_idx], y.iloc[train_idx])
        folds.append(scores(y.iloc[val_idx], p_trash(model, X.iloc[val_idx])))
        chosen.append(params)
    return summarize(folds), chosen


def correct_by_kind(data, p):
    """Share of each kind the model gets right: trash kinds called trash, working payloads called not trash."""
    predicted_trash = np.asarray(p) >= THRESHOLD
    result = {}
    for kind in KINDS:
        rows = (data["kind"] == kind).to_numpy()
        if not rows.any():
            continue
        right = predicted_trash[rows] if kind != "working payload" else ~predicted_trash[rows]
        result[KIND_KEYS[kind]] = {"share": float(right.mean()), "rows": int(rows.sum())}
    return result


def launch_year_check(data, rf_params):
    """Train the chosen forest settings on launches before the latest launch year in the snapshot and score
    that year's launches. A stress test inside one snapshot, not a forecast for objects without labels."""
    year = data["launch_year"]
    latest = int(year.max())
    before, during = data[year < latest], data[year == latest]
    if before["is_trash"].nunique() < 2 or during.empty:
        return {"skipped": f"needs both classes before {latest} and some launches in {latest}"}
    model = random_forest(**rf_params).fit(before[FEATURES], before["is_trash"])
    return {
        "trainedOn": f"launches before {latest}", "scoredOn": f"launches in {latest}",
        "trainRows": len(before), "trainLaunches": int(before["launch_group"].nunique()),
        "testLaunches": int(during["launch_group"].nunique()),
        **scores(during["is_trash"], p_trash(model, during[FEATURES]), during["launch_group"]),
    }


def unknown_breakdown(unknowns, unknown_p):
    """Unknowns by the reason the catalog can't label them; the buckets are disjoint and sum to the total."""
    reasons = unknown_reason(unknowns) if len(unknowns) else pd.Series([], dtype=str)
    predicted = np.asarray(unknown_p) >= THRESHOLD
    buckets = {reason: {"rows": int((reasons == reason).sum()),
                        "predictedTrash": int(predicted[(reasons == reason).to_numpy()].sum())}
               for reason in UNKNOWN_REASONS}
    if sum(b["rows"] for b in buckets.values()) != len(unknowns):
        raise RuntimeError("unknown-reason buckets don't add up to the number of unknowns")
    return buckets


def orbit_conventions(data):
    """The two orbital patterns the error analysis leans on, measured on the training population: how far
    above the geostationary altitude objects in the GEO region sit (by kind), and where working and dead
    Globalstar satellites sit."""
    geo = data[data["PERIOD"].between(1300, 1600)]
    offsets = (geo["PERIGEE"] - GEO_ALTITUDE_KM).groupby(geo["kind"])
    globalstar = data[data["OBJECT_NAME"].str.upper().str.startswith("GLOBALSTAR")]
    return {
        "geostationary": {
            "population": "training population with a period of 1,300-1,600 minutes",
            "measure": f"median perigee minus {GEO_ALTITUDE_KM:,} km",
            "byKind": {KIND_KEYS[k]: {"medianOffsetKm": float(g.median()), "rows": len(g)} for k, g in offsets},
        },
        "globalstar": {
            "population": "training population named GLOBALSTAR*",
            "byLabel": {("notTrash" if label == "not trash" else "trash"):
                        {"medianPerigeeKm": float(g["PERIGEE"].median()), "rows": len(g)}
                        for label, g in globalstar.groupby("label")},
        },
    }


# ---- Report helpers -----------------------------------------------------------------------------------------

def object_rows(data, p, rows):
    """Objects for the ranked lists. `confidence` is the probability of the class the model chose."""
    return [{
        "noradId": int(data.at[i, "NORAD_CAT_ID"]), "name": data.at[i, "OBJECT_NAME"],
        "kind": data.at[i, "kind"], "label": data.at[i, "label"],
        "predicted": "trash" if p[i] >= THRESHOLD else "not trash",
        "confidence": float(max(p[i], 1 - p[i])), "trashProbability": float(p[i]),
        "perigee": float(data.at[i, "PERIGEE"]), "apogee": float(data.at[i, "APOGEE"]),
        "inclination": float(data.at[i, "INCLINATION"]), "period": float(data.at[i, "PERIOD"]),
    } for i in rows]


def clean(value):
    """JSON-safe copy at full precision: numpy types to Python, inf/NaN to null."""
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, (float, np.floating)):
        return float(value) if math.isfinite(value) else None
    return value


def text_digest(*parts):
    digest = hashlib.sha256()
    for part in parts:
        digest.update(part if isinstance(part, bytes) else str(part).encode())
        digest.update(b"\0")
    return digest.hexdigest()


def environment():
    packages = ["scikit-learn", "numpy", "scipy", "pandas", "joblib"]
    return {"python": platform.python_version(), **{p: importlib.metadata.version(p) for p in packages}}


def release_inputs(data, test, rf_params):
    """Everything that determines the trained models. Two runs share a release ID only if all of it matches."""
    rows = pd.util.hash_pandas_object(data[["NORAD_CAT_ID", *FEATURES, "is_trash", "launch_group"]], index=False)
    code = sorted(Path(__file__).parent.glob("*.py"))
    return {
        "snapshot": {"file": SNAPSHOT_PATH.name, "sha256": release.sha256(SNAPSHOT_PATH)},
        "definition": {"file": DEFINITION_PATH.name, "sha256": release.sha256(DEFINITION_PATH)},
        "trainingData": {"rows": len(data), "sha256": text_digest(rows.to_numpy().tobytes())},
        "split": {"testRows": len(test), "sha256": text_digest(*sorted(test["NORAD_CAT_ID"].tolist()))},
        "code": {"files": [p.name for p in code], "sha256": text_digest(*(p.read_bytes() for p in code))},
        "settings": {"seed": SEED, "folds": N_FOLDS, "threshold": THRESHOLD, "forestTrees": RF_TREES,
                     "forestGrid": RF_GRID, "forestParams": rf_params},
        "environment": environment(),
    }


def save_model(model, name, path, trained_at, params=None, release_id=None):
    artifact = {
        "model": model, "name": name, "features": FEATURES, "modelVersion": MODEL_VERSION,
        "releaseId": release_id, "trainedAt": trained_at, "environment": environment(),
        "threshold": THRESHOLD, "classes": {"0": "not_trash", "1": "trash"}, "params": params,
        "snapshot": SNAPSHOT_PATH.name,
    }
    joblib.dump(artifact, path, compress=3)
    return path.stat().st_size


# ---- Main ---------------------------------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models-dir", type=Path, default=MODELS_DIR)
    parser.add_argument("--figures-dir", type=Path, default=FIGURES_DIR)
    args = parser.parse_args()
    trained_at = datetime.now(timezone.utc).isoformat(timespec="seconds")

    data = load_training_set()
    train_idx, test_idx = split_by_launch(data)
    train, test = data.iloc[train_idx].reset_index(drop=True), data.iloc[test_idx].reset_index(drop=True)
    print(f"Training rows {len(data):,}: train {len(train):,} ({train['launch_group'].nunique():,} launches), "
          f"test {len(test):,} ({test['launch_group'].nunique():,} launches)")

    print("Tuning the random forest (grouped 5-fold CV)...")
    rf_params, tuning_results, tuning_summary = tune_forest(train)
    print(f"  chosen {rf_params}")

    models = candidate_models(rf_params)
    comparison, fitted, test_p = {}, {}, {}
    nested_choices = None
    no_starlink = ~test["is_starlink"].to_numpy()
    no_fengyun = (test["launch_group"] != FENGYUN_1C).to_numpy()
    for key, (label, model) in models.items():
        print(f"Evaluating {label}...")
        if key == "random_forest":
            print("  nested grouped CV (tuning inside each of 5 folds)...")
            grouped, nested_choices = nested_forest_cv(train)
        else:
            grouped = cross_validate(model, train, grouped_folds(), train["launch_group"])
        random_cv = cross_validate(model, train, StratifiedKFold(N_FOLDS, shuffle=True, random_state=SEED))
        fitted[key] = clone(model).fit(train[FEATURES], train["is_trash"])
        test_p[key] = p_trash(fitted[key], test[FEATURES])
        y, p, g = test["is_trash"].to_numpy(), test_p[key], test["launch_group"].to_numpy()
        comparison[key] = {
            "label": label,
            "groupedCv": grouped,
            "groupedCvMethod": "nested (tuned inside each outer fold)" if key == "random_forest" else "plain",
            "randomCv": random_cv,
            "test": scores(y, p, g),
            "testExcludingStarlink": scores(y[no_starlink], p[no_starlink], g[no_starlink]),
            "testExcludingFengyun1c": scores(y[no_fengyun], p[no_fengyun], g[no_fengyun]),
            "correctByKind": correct_by_kind(test, p),
            "correctByKindExcludingFengyun1c": correct_by_kind(test[no_fengyun], p[no_fengyun]),
        }
        show = lambda v: "n/a" if v is None else f"{v:.3f}"  # noqa: E731
        ba = grouped["balancedAccuracy"]
        print(f"  grouped CV balanced accuracy {show(ba and ba['mean'])} ± {show(ba and ba['std'])} | "
              f"random CV {show(random_cv['balancedAccuracy'] and random_cv['balancedAccuracy']['mean'])} | "
              f"test {show(comparison[key]['test']['balancedAccuracy'])}")

    rf, rf_p, rf_test = fitted["random_forest"], test_p["random_forest"], comparison["random_forest"]
    print("Sensitivity: training on earlier launch years...")
    launch_year = launch_year_check(data, rf_params)
    permutation = permutation_importance(rf, test[FEATURES], test["is_trash"], scoring="balanced_accuracy",
                                         n_repeats=10, random_state=SEED)
    impurity = dict(zip(FEATURES, rf.feature_importances_))
    permuted = {f: {"mean": permutation.importances_mean[i], "std": permutation.importances_std[i]}
                for i, f in enumerate(FEATURES)}

    unknowns = load_unknowns()
    unknown_p = p_trash(rf, unknowns[FEATURES]) if len(unknowns) else np.array([])

    order = np.argsort(-rf_p, kind="stable")
    wrong = np.flatnonzero((rf_p >= THRESHOLD) != test["is_trash"].to_numpy().astype(bool))
    wrong_by_confidence = wrong[np.argsort(-np.abs(rf_p[wrong] - 0.5), kind="stable")]
    fengyun_test = test[test["launch_group"] == FENGYUN_1C]

    inputs = release_inputs(data, test, rf_params)
    release_id = f"{MODEL_VERSION}-{text_digest(json.dumps(inputs, sort_keys=True))[:12]}"
    rf.set_params(n_jobs=None)  # one-row predictions in the service don't need a thread pool

    report = {
        "schemaVersion": SCHEMA_VERSION,
        "modelVersion": MODEL_VERSION,
        "releaseId": release_id,
        "trainedAt": trained_at,
        "environment": inputs["environment"],
        "snapshot": {"source": "CelesTrak SATCAT", "file": SNAPSHOT_PATH.name, "rows": len(data)},
        "population": population_summary(),
        "definition": load_definition().get("definition", "debris + rocket bodies + nonoperational payloads"),
        "features": FEATURES,
        "model": {"key": "random_forest", "label": "Random forest", "trees": RF_TREES, "params": rf_params,
                  "classWeight": "balanced", "threshold": THRESHOLD, "status": "deployment candidate",
                  "trainedOn": "the training split (80% of launch groups); not refit on all rows"},
        "split": "80/20 grouped by launch",
        "scoringUnit": "object, unless a block says launchWeighted",
        "splitDetails": {
            "trainRows": len(train), "testRows": len(test), "testRowShare": len(test) / len(data),
            "trainLaunches": train["launch_group"].nunique(), "testLaunches": test["launch_group"].nunique(),
            "totalLaunches": data["launch_group"].nunique(),
            "testLaunchShare": test["launch_group"].nunique() / data["launch_group"].nunique(),
            "trainTrashShare": train["is_trash"].mean(), "testTrashShare": test["is_trash"].mean(),
            "testStarlinkRows": int(test["is_starlink"].sum()),
            "fengyun1cTestRows": len(fengyun_test),
            "fengyun1cTestKinds": {KIND_KEYS[k]: int(n) for k, n in fengyun_test["kind"].value_counts().items()},
            "largestTestLaunches": test["launch_group"].value_counts().head(5).to_dict(),
            "sharedLaunches": len(set(train["launch_group"]) & set(test["launch_group"])),
        },
        # The headline block the Findings page reads (plan.md §4); test-set numbers for the forest.
        "metrics": {
            "balancedAccuracy": rf_test["test"]["balancedAccuracy"],
            "baselineBalancedAccuracy": comparison["baseline"]["test"]["balancedAccuracy"],
            "groupedCvBalancedAccuracy": rf_test["groupedCv"]["balancedAccuracy"]["mean"],
            "groupedCvBalancedAccuracyStd": rf_test["groupedCv"]["balancedAccuracy"]["std"],
            "randomSplitBalancedAccuracy": rf_test["randomCv"]["balancedAccuracy"]["mean"],
            "launchWeightedBalancedAccuracy": rf_test["test"]["launchWeighted"]["balancedAccuracy"],
            "launchYearBalancedAccuracy": launch_year.get("balancedAccuracy"),
            "trashRecall": rf_test["test"]["trashRecall"],
            "notTrashRecall": rf_test["test"]["notTrashRecall"],
            "trashPrecision": rf_test["test"]["trashPrecision"],
            "rocAuc": rf_test["test"]["rocAuc"],
            "prAuc": rf_test["test"]["prAuc"],
            "support": rf_test["test"]["support"],
            "confusionMatrix": rf_test["test"]["confusionMatrix"],
            "recallByKind": {k: v["share"] for k, v in rf_test["correctByKind"].items()},
            "excludingStarlink": {k: rf_test["testExcludingStarlink"][k]
                                  for k in ("balancedAccuracy", "trashRecall", "notTrashRecall", "trashPrecision",
                                            "support")},
            "excludingFengyun1c": {k: rf_test["testExcludingFengyun1c"][k]
                                   for k in ("balancedAccuracy", "trashRecall", "notTrashRecall", "trashPrecision",
                                             "support")},
        },
        "sensitivity": {"launchYear": launch_year},
        "featureImportances": impurity,
        "permutationImportances": permuted,
        "unknowns": {"count": len(unknowns), "predictedTrash": int((unknown_p >= THRESHOLD).sum()),
                     "byType": unknown_breakdown(unknowns, unknown_p)},
        "rankedListsPopulation": "test set (held-out launches)",
        "mostConfidentTrash": object_rows(test, rf_p, order[:10]),
        "mostConfidentMistakes": object_rows(test, rf_p, wrong_by_confidence[:15]),
        "orbitConventions": orbit_conventions(data),
        "comparison": comparison,
        "tuning": {"grid": RF_GRID, "trees": RF_TREES, "results": tuning_results, **tuning_summary,
                   "nestedChoices": nested_choices,
                   "rule": "simplest setting within one standard error of the best grouped-CV balanced accuracy"},
    }
    report = clean(report)
    jsonschema.validate(report, json.loads(SCHEMA_PATH.read_text()))

    # Stage the whole release, verify it from disk, then swap it in (training/release.py).
    target = args.models_dir
    target.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{target.name}.staging-", dir=target.parent))
    figure_staging = Path(tempfile.mkdtemp(prefix=f".{target.name}.figures-", dir=target.parent))
    umask = os.umask(0)
    os.umask(umask)
    os.chmod(staging, 0o777 & ~umask)  # mkdtemp makes it private; the published folder shouldn't be
    try:
        sizes = {}
        for key, name in release.ARTIFACTS.items():
            params = rf_params if key == "random_forest" else None
            sizes[name] = save_model(fitted[key], key, staging / name, trained_at, params, release_id)
        report["model"]["fileBytes"] = sizes["model.joblib"]
        (staging / "report.json").write_text(json.dumps(report, indent=2) + "\n")
        manifest = {
            "releaseId": release_id, "modelVersion": MODEL_VERSION, "trainedAt": trained_at, "inputs": inputs,
            "artifacts": {name: {"sha256": release.sha256(staging / name), "bytes": (staging / name).stat().st_size}
                          for name in [*release.ARTIFACTS.values(), "report.json"]},
        }
        (staging / "manifest.json").write_text(json.dumps(clean(manifest), indent=2) + "\n")
        figures.render_all(comparison, test, test_p, permuted, figure_staging)
        release.verify_release(staging, test)
        release.publish(staging, target)
        args.figures_dir.mkdir(parents=True, exist_ok=True)
        for figure in sorted(figure_staging.glob("*.png")):
            shutil.move(str(figure), args.figures_dir / figure.name)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        shutil.rmtree(figure_staging, ignore_errors=True)

    test_scores = rf_test["test"]
    print(f"\nRandom forest on the test set: balanced accuracy {test_scores['balancedAccuracy']:.3f}, "
          f"trash recall {test_scores['trashRecall']:.3f}, precision {test_scores['trashPrecision']:.3f}")
    print(f"Published release {release_id} to {target} (model.joblib {sizes['model.joblib'] / 1e6:.1f} MB)")
    print(f"Wrote figures to {args.figures_dir}")


if __name__ == "__main__":
    main()

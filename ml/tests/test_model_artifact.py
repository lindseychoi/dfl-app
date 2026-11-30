"""The release the Flask service will load (ml/models): it matches its manifest, loads with the pinned
packages, follows the report schema, and reproduces its reported results on the held-out set.

If these fail after changing packages or the training code, retrain:  make train

The test functions take the loaded artifact as an argument and read REPORT_PATH when called, so a
substituted model or edited report can be checked against them directly.
"""
import functools
import json

import joblib
import jsonschema
import numpy as np
import pandas as pd
import pytest
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import roc_auc_score

from app.config import MODELS_DIR
from training import release
from training.dataset import FEATURES, load_training_set
from training.train import SCHEMA_PATH, environment, split_by_launch

MODEL_PATH = MODELS_DIR / "model.joblib"
REPORT_PATH = MODELS_DIR / "report.json"
MANIFEST_PATH = MODELS_DIR / "manifest.json"


@functools.lru_cache(maxsize=1)
def held_out():
    """The test split, rebuilt from the frozen CSV the same way training builds it."""
    data = load_training_set()
    return data.iloc[split_by_launch(data)[1]].reset_index(drop=True)


def read_report():
    return json.loads(REPORT_PATH.read_text())


@pytest.fixture(scope="module")
def artifact():
    assert MODEL_PATH.exists(), "ml/models/model.joblib is missing; run `make train`"
    return joblib.load(MODEL_PATH)


def orbit(perigee, apogee, inclination, period):
    return pd.DataFrame([{"PERIGEE": perigee, "APOGEE": apogee, "INCLINATION": inclination, "PERIOD": period}],
                        columns=FEATURES)


def test_artifact_describes_itself(artifact):
    report = read_report()
    model = artifact["model"]
    assert artifact["name"] == "random_forest"
    assert artifact["features"] == FEATURES
    assert isinstance(model, RandomForestClassifier), f"model.joblib holds a {type(model).__name__}"
    assert list(model.classes_) == [0, 1]
    assert model.n_estimators == report["model"]["trees"]
    assert {k: model.get_params()[k] for k in report["model"]["params"]} == report["model"]["params"]
    assert artifact["threshold"] == report["model"]["threshold"]
    assert artifact["releaseId"] == report["releaseId"]


def test_model_returns_a_probability(artifact):
    p = artifact["model"].predict_proba(orbit(764, 766, 98.2, 100.2))[0]  # Envisat-like
    assert len(p) == 2
    assert 0 <= p[1] <= 1


def test_a_starlink_shell_orbit_is_not_trash(artifact):
    # 11,000+ working Starlink satellites sit near 550 km at 53 degrees, so this is the model's surest call.
    p_trash = artifact["model"].predict_proba(orbit(548, 552, 53.05, 95.6))[0, 1]
    assert p_trash < artifact["threshold"]


def test_report_matches_the_model(artifact):
    """Replay the held-out set through the loaded model and compare with what the report claims."""
    report = read_report()
    test = held_out()
    assert report["releaseId"] == artifact["releaseId"]
    assert report["trainedAt"] == artifact["trainedAt"]
    assert report["features"] == artifact["features"]

    matrix = release.replay(artifact, test)
    assert matrix == report["metrics"]["confusionMatrix"], "the model doesn't reproduce the reported matrix"
    assert matrix == report["comparison"]["random_forest"]["test"]["confusionMatrix"]
    (tn, fp), (fn, tp) = matrix
    assert report["metrics"]["support"] == {"notTrash": int((test["is_trash"] == 0).sum()),
                                            "trash": int(test["is_trash"].sum())}
    assert report["metrics"]["trashRecall"] == pytest.approx(tp / (tp + fn))
    assert report["metrics"]["notTrashRecall"] == pytest.approx(tn / (tn + fp))
    assert report["metrics"]["trashPrecision"] == pytest.approx(tp / (tp + fp))
    assert report["metrics"]["balancedAccuracy"] == pytest.approx((tp / (tp + fn) + tn / (tn + fp)) / 2)
    p_trash = artifact["model"].predict_proba(test[FEATURES])[:, 1]
    assert report["metrics"]["rocAuc"] == pytest.approx(roc_auc_score(test["is_trash"], p_trash))


@pytest.mark.parametrize("key, name", release.ARTIFACTS.items())
def test_every_shipped_model_reproduces_its_results(key, name):
    shipped = joblib.load(MODELS_DIR / name)
    report = read_report()
    assert shipped["name"] == key
    assert shipped["releaseId"] == report["releaseId"]
    assert release.replay(shipped, held_out()) == report["comparison"][key]["test"]["confusionMatrix"]


def test_release_matches_its_manifest():
    manifest = json.loads(MANIFEST_PATH.read_text())
    assert manifest["releaseId"] == read_report()["releaseId"]
    assert set(manifest["artifacts"]) == {*release.ARTIFACTS.values(), "report.json"}
    for name, entry in manifest["artifacts"].items():
        assert release.sha256(MODELS_DIR / name) == entry["sha256"], f"{name} changed after release"


def test_environment_matches_the_release():
    """Saved models are only trusted with the packages that wrote them (pinned in requirements.txt)."""
    recorded = json.loads(MANIFEST_PATH.read_text())["inputs"]["environment"]
    current = environment()
    for package in ("scikit-learn", "numpy", "scipy", "joblib"):
        assert current[package] == recorded[package], f"{package} {current[package]} != trained with {recorded[package]}"
    assert current["python"].split(".")[:2] == recorded["python"].split(".")[:2]


def test_report_follows_its_schema():
    jsonschema.validate(read_report(), json.loads(SCHEMA_PATH.read_text()))


def test_ranked_lists_come_from_the_test_set():
    report = read_report()
    test_ids = set(held_out()["NORAD_CAT_ID"])
    for entry in report["mostConfidentTrash"] + report["mostConfidentMistakes"]:
        assert entry["noradId"] in test_ids
        assert entry["confidence"] == pytest.approx(max(entry["trashProbability"], 1 - entry["trashProbability"]))
    assert np.all(np.diff([e["trashProbability"] for e in report["mostConfidentTrash"]]) <= 0)


def test_summary_tables_render_from_the_report(capsys):
    from training import summarize
    summarize.main(REPORT_PATH)
    out = capsys.readouterr().out
    assert read_report()["releaseId"] in out
    assert "| Random forest |" in out and "n/a |" in out  # the baseline's undefined precision

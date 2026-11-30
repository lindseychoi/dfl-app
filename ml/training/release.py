"""Publishing a trained release so readers never see a mix of two runs.

A release is the folder ml/models: model.joblib (the forest the Flask service will load), the comparison
models, report.json and manifest.json. train.py:
  1. writes every file into a fresh staging folder next to the release folder,
  2. calls verify_release(), which reloads each model from staging, replays the held-out set, and checks the
     results, digests and release ID against report.json and manifest.json, then
  3. calls publish(), which swaps the staging folder in with two renames, under a lock so two runs can't
     interleave. A failure at any step before the swap leaves the previous release untouched.

During the swap there is a moment with no release folder, never a mixed one. If a run dies inside that
moment, the next publish() (or recover()) puts the previous release back.

Figures are report illustrations, not part of the release: train.py renders them before publishing (so a
figure failure blocks the release) and copies them into resources/figures afterward.
"""
import hashlib
import json
import os
import shutil
from contextlib import contextmanager
from pathlib import Path

import joblib
from sklearn.metrics import confusion_matrix

# Report key -> file name for every model the release ships.
ARTIFACTS = {
    "random_forest": "model.joblib",
    "logistic_regression": "logistic_regression.joblib",
    "naive_bayes": "naive_bayes.joblib",
}
RELEASE_FILES = {*ARTIFACTS.values(), "report.json", "manifest.json"}


class ReleaseError(RuntimeError):
    """A staged release failed verification or couldn't be published."""


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def replay(artifact, frame):
    """Confusion matrix (rows actual not trash / trash, columns predicted) of a saved artifact on `frame`,
    using the artifact's own feature order, class order and threshold."""
    model = artifact["model"]
    p_trash = model.predict_proba(frame[artifact["features"]])[:, list(model.classes_).index(1)]
    return confusion_matrix(frame["is_trash"], p_trash >= artifact["threshold"], labels=[0, 1]).tolist()


def verify_release(folder, test):
    """Raise ReleaseError unless every file in `folder` matches the manifest and every model reproduces its
    reported test-set confusion matrix on `test`."""
    folder = Path(folder)
    report = json.loads((folder / "report.json").read_text())
    manifest = json.loads((folder / "manifest.json").read_text())
    problems = []
    if manifest["releaseId"] != report["releaseId"]:
        problems.append("manifest and report name different releases")
    if report["metrics"]["confusionMatrix"] != report["comparison"]["random_forest"]["test"]["confusionMatrix"]:
        problems.append("headline confusion matrix differs from the forest's test result")
    for key, name in ARTIFACTS.items():
        path = folder / name
        if sha256(path) != manifest["artifacts"][name]["sha256"]:
            problems.append(f"{name} digest differs from the manifest")
            continue
        artifact = joblib.load(path)
        if artifact["releaseId"] != report["releaseId"]:
            problems.append(f"{name} belongs to release {artifact['releaseId']}")
        if replay(artifact, test) != report["comparison"][key]["test"]["confusionMatrix"]:
            problems.append(f"{name} doesn't reproduce its reported test confusion matrix")
    if problems:
        raise ReleaseError("Release failed verification: " + "; ".join(problems))


def _previous(target):
    return target.with_name(f".{target.name}.previous")


def recover(target):
    """Put the previous release back if a run died between the two renames in publish()."""
    target, previous = Path(target), _previous(Path(target))
    if not target.exists() and previous.exists():
        os.replace(previous, target)


@contextmanager
def publish_lock(target):
    lock = Path(target).with_name(f".{Path(target).name}.lock")
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise ReleaseError(f"Another run is publishing to {target} (lock file {lock}). "
                           "If no training run is active, delete the lock file and retry.") from None
    try:
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        yield
    finally:
        lock.unlink(missing_ok=True)


def publish(staging, target):
    """Make the verified `staging` folder the release at `target`. Files in the old release that the
    trainer doesn't write (such as .gitkeep) are carried over."""
    staging, target = Path(staging), Path(target)
    with publish_lock(target):
        recover(target)
        if target.exists():
            for item in target.iterdir():
                if item.name not in RELEASE_FILES and not (staging / item.name).exists():
                    if item.is_dir():
                        shutil.copytree(item, staging / item.name)
                    else:
                        shutil.copy2(item, staging / item.name)
        previous = _previous(target)
        if previous.exists():
            shutil.rmtree(previous)
        if target.exists():
            os.replace(target, previous)
        os.replace(staging, target)
        shutil.rmtree(previous, ignore_errors=True)

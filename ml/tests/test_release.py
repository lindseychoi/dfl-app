"""Publishing through the real training CLI, on a small sample with tiny forests so it runs in seconds."""
import json
import sys

import pytest

from training import release, train


@pytest.fixture
def small_run(tmp_path, monkeypatch):
    data = train.load_training_set()
    # Every kind, both classes, and enough launches for grouped folds.
    sample = data.groupby("kind").sample(n=65, random_state=17).reset_index(drop=True)
    monkeypatch.setattr(train, "load_training_set", lambda: sample)
    monkeypatch.setattr(train, "RF_TREES", 3)
    monkeypatch.setattr(train, "RF_GRID", {"max_depth": [3], "min_samples_leaf": [1]})
    monkeypatch.setattr(train.figures, "render_all", lambda *args: None)
    models = tmp_path / "models"
    monkeypatch.setattr(sys, "argv", ["train", "--models-dir", str(models), "--figures-dir", str(tmp_path / "fig")])
    return models, sample


def snapshot(folder):
    return {p.name: p.read_bytes() for p in folder.iterdir() if p.is_file()}


def test_publishes_a_complete_verified_release(small_run):
    models, sample = small_run
    models.mkdir()
    (models / ".gitkeep").touch()
    train.main()
    assert {p.name for p in models.iterdir()} == release.RELEASE_FILES | {".gitkeep"}
    test = sample.iloc[train.split_by_launch(sample)[1]]
    release.verify_release(models, test)
    assert not list(models.parent.glob(f".{models.name}.*")), "staging or lock files were left behind"


def test_failed_save_keeps_the_previous_release(small_run, monkeypatch):
    models, _ = small_run
    train.main()
    before = snapshot(models)
    original = train.save_model

    def failing(model, name, path, trained_at, *args, **kwargs):
        if name == "naive_bayes":
            raise OSError("injected storage failure")
        return original(model, name, path, "second-generation", *args, **kwargs)

    monkeypatch.setattr(train, "save_model", failing)
    with pytest.raises(OSError, match="injected"):
        train.main()
    assert snapshot(models) == before
    assert not list(models.parent.glob(f".{models.name}.*"))


def test_failed_verification_keeps_the_previous_release(small_run, monkeypatch):
    models, _ = small_run
    train.main()
    before = snapshot(models)

    def reject(*args):
        raise release.ReleaseError("injected verification failure")

    monkeypatch.setattr(release, "verify_release", reject)
    with pytest.raises(release.ReleaseError):
        train.main()
    assert snapshot(models) == before


def test_verification_catches_a_mismatched_report(small_run):
    models, sample = small_run
    train.main()
    test = sample.iloc[train.split_by_launch(sample)[1]]
    report = json.loads((models / "report.json").read_text())
    report["comparison"]["naive_bayes"]["test"]["confusionMatrix"] = [[0, 0], [0, 0]]
    (models / "report.json").write_text(json.dumps(report))
    with pytest.raises(release.ReleaseError, match="naive_bayes.joblib doesn't reproduce"):
        release.verify_release(models, test)


def test_a_held_lock_blocks_publishing(small_run):
    models, _ = small_run
    lock = models.with_name(f".{models.name}.lock")
    lock.write_text("12345")
    with pytest.raises(release.ReleaseError, match="Another run"):
        train.main()
    assert not models.exists()
    assert lock.exists()  # someone else's lock is left alone


def test_recover_restores_a_release_interrupted_mid_swap(tmp_path):
    target, previous = tmp_path / "models", tmp_path / ".models.previous"
    previous.mkdir()
    (previous / "model.joblib").write_text("old")
    release.recover(target)
    assert (target / "model.joblib").read_text() == "old"
    assert not previous.exists()


def test_train_with_no_unknowns(small_run, monkeypatch):
    models, sample = small_run
    monkeypatch.setattr(train, "load_unknowns", lambda: sample.iloc[:0].copy())
    train.main()
    unknowns = json.loads((models / "report.json").read_text())["unknowns"]
    assert unknowns["count"] == 0 and unknowns["predictedTrash"] == 0


def test_release_id_follows_the_inputs(small_run, monkeypatch):
    models, _ = small_run
    train.main()
    first = json.loads((models / "manifest.json").read_text())["releaseId"]
    train.main()
    assert json.loads((models / "manifest.json").read_text())["releaseId"] == first  # same inputs, same ID
    monkeypatch.setattr(train, "RF_GRID", {"max_depth": [4], "min_samples_leaf": [1]})
    train.main()
    assert json.loads((models / "manifest.json").read_text())["releaseId"] != first

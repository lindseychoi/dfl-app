"""The split, the models and the scores, on the frozen snapshot and small fixtures."""
import numpy as np
import pandas as pd
import pytest

from training.dataset import FEATURES, load_training_set
from training.train import (candidate_models, clean, correct_by_kind, launch_weighted, naive_bayes, scores,
                            split_by_launch, unknown_breakdown)


@pytest.fixture(scope="module")
def data():
    return load_training_set()


def test_split_never_puts_one_launch_on_both_sides(data):
    train_idx, test_idx = split_by_launch(data)
    train, test = data.iloc[train_idx], data.iloc[test_idx]
    assert not set(train["launch_group"]) & set(test["launch_group"])
    assert len(train) + len(test) == len(data)
    assert 0.15 < len(test) / len(data) < 0.25
    assert abs(test["is_trash"].mean() - data["is_trash"].mean()) < 0.03


def test_split_is_reproducible(data):
    first, second = split_by_launch(data), split_by_launch(data)
    assert np.array_equal(first[1], second[1])


def test_every_model_takes_the_four_features_and_returns_a_probability(data):
    sample = data.sample(2_000, random_state=0)
    models = candidate_models({"max_depth": 6})
    assert set(models) == {"baseline", "naive_bayes", "naive_bayes_no_period", "logistic_regression",
                           "random_forest"}
    for _, (name, model) in models.items():
        model.fit(sample[FEATURES], sample["is_trash"])
        p = model.predict_proba(sample[FEATURES].head(5))
        assert p.shape == (5, 2), name
        assert ((p >= 0) & (p <= 1)).all(), name


def test_naive_bayes_without_period_ignores_period(data):
    sample = data.sample(2_000, random_state=0)
    model = naive_bayes(drop_period=True).fit(sample[FEATURES], sample["is_trash"])
    changed = sample[FEATURES].head(20).assign(PERIOD=1_000.0)
    assert np.allclose(model.predict_proba(sample[FEATURES].head(20)), model.predict_proba(changed))


def test_correct_by_kind():
    frame = pd.DataFrame({"kind": ["debris", "debris", "dead payload", "working payload", "working payload"]})
    result = correct_by_kind(frame, np.array([0.9, 0.1, 0.8, 0.2, 0.7]))
    assert result == {
        "debris": {"share": 0.5, "rows": 2},
        "deadPayload": {"share": 1.0, "rows": 1},
        "workingPayload": {"share": 0.5, "rows": 2},
    }


# ---- Scores on awkward slices --------------------------------------------------------------------------------

def test_scores_on_both_classes():
    result = scores([0, 0, 1, 1], np.array([0.1, 0.6, 0.7, 0.4]))
    assert result["confusionMatrix"] == [[1, 1], [1, 1]]
    assert result["support"] == {"notTrash": 2, "trash": 2}
    assert result["balancedAccuracy"] == 0.5
    assert result["trashPrecision"] == 0.5


def test_one_class_slice_does_not_claim_perfect_balanced_accuracy():
    result = clean(scores([1, 1], np.array([0.8, 0.9])))
    assert result["trashRecall"] == 1.0
    assert result["notTrashRecall"] is None
    assert result["balancedAccuracy"] is None
    assert result["rocAuc"] is None and result["prAuc"] is None
    assert result["support"] == {"notTrash": 0, "trash": 2}


def test_empty_slice_scores_nothing():
    result = clean(scores([], np.array([]), groups=[]))
    assert result["rows"] == 0
    assert result["confusionMatrix"] == [[0, 0], [0, 0]]
    assert all(result[k] is None for k in ("balancedAccuracy", "trashRecall", "notTrashRecall",
                                             "trashPrecision", "rocAuc", "prAuc", "brierScore"))


def test_no_predicted_trash_leaves_precision_undefined():
    assert scores([0, 1], np.array([0.1, 0.2]))["trashPrecision"] is None


def test_launch_weighting_gives_each_launch_one_vote():
    # Trash: launch A has 3 objects all right, launch B has 1 object wrong -> object recall 0.75, launch recall 0.5.
    y = np.array([1, 1, 1, 1, 0, 0])
    pred = np.array([1, 1, 1, 0, 0, 0])
    groups = ["A", "A", "A", "B", "C", "C"]
    result = launch_weighted(y, pred, groups)
    assert result["trashRecall"] == 0.5
    assert result["notTrashRecall"] == 1.0
    assert result["balancedAccuracy"] == 0.75
    assert result["launches"] == {"notTrash": 1, "trash": 2}


def test_unknown_breakdown_buckets_each_unknown_once():
    unknowns = pd.DataFrame({"OBJECT_TYPE": ["PAY", "PAY", "UNK", "TBA"], "OPS_STATUS_CODE": ["", "?", "", ""]})
    result = unknown_breakdown(unknowns, np.array([0.9, 0.1, 0.6, 0.2]))
    assert result == {
        "payloadBlankStatus": {"rows": 1, "predictedTrash": 1},
        "payloadUnrecognizedStatus": {"rows": 1, "predictedTrash": 0},
        "unknownType": {"rows": 1, "predictedTrash": 1},
        "otherType": {"rows": 1, "predictedTrash": 0},
    }


def test_unknown_breakdown_with_no_unknowns():
    empty = pd.DataFrame({"OBJECT_TYPE": pd.Series([], dtype=str), "OPS_STATUS_CODE": pd.Series([], dtype=str)})
    assert all(b == {"rows": 0, "predictedTrash": 0} for b in unknown_breakdown(empty, np.array([])).values())

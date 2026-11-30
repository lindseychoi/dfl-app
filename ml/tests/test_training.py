import pytest

from app import training

RULE = training.load_definition()


@pytest.mark.parametrize(
    ("object_type", "status", "blank_status", "label"),
    [
        ("DEB", "", "unknown", 1),
        ("R/B", "", "unknown", 1),
        ("PAY", "-", "unknown", 1),
        ("PAY", "+", "unknown", 0),
        ("PAY", "P", "unknown", 0),
        ("PAY", "", "unknown", None),
        ("PAY", "", "trash", 1),
        ("PAY", "?", "trash", None),
        ("UNK", "", "trash", None),
    ],
)
def test_label_for(object_type, status, blank_status, label):
    assert training.label_for(RULE, object_type, status, blank_status) == label


@pytest.mark.parametrize("bad", [{"starlink": "maybe"}, {"blank_status": "dead"}, {"trees": 10}, {"test_share": 0.5}])
def test_settings_are_checked(bad):
    with pytest.raises(ValueError):
        training.Settings(**bad)


def test_trains_on_the_same_rows_as_the_app(trained):
    """The counts plan.md §4 and ml/data/README.md rely on: in Earth orbit, all four orbital values."""
    counts = trained[1]["counts"]
    assert counts["rows"] == 71_231
    assert counts["inOrbit"] == 35_141
    assert counts["withOrbitalValues"] == 34_797
    assert (counts["trash"], counts["notTrash"], counts["unknown"]) == (16_051, 17_294, 1_452)
    assert counts["train"] + counts["test"] == counts["labeled"]


def test_report_has_what_findings_needs(trained):
    report = trained[1]
    metrics = report["metrics"]
    assert report["snapshot"]["file"] == "satcat-2026-11-03.csv"
    assert report["settings"] == {"starlink": "include", "blank_status": "unknown", "trees": 50, "test_share": 0.2}
    assert metrics["baselineBalancedAccuracy"] == 0.5
    assert metrics["balancedAccuracy"] > 0.9
    assert set(metrics["recallByKind"]) == {"debris", "rocketBody", "deadPayload"}
    assert len(report["mostConfidentTrash"]) == training.TOP_UNKNOWNS


def test_settings_change_the_training_rows():
    _, report = training.train(training.Settings(starlink="exclude", blank_status="trash", trees=50))
    counts = report["counts"]
    assert counts["starlinkLeftOut"] > 11_000
    # Blank-status payloads move from unknown to trash
    assert counts["unknown"] < 1_452
    assert "blankStatusPayload" in report["metrics"]["recallByKind"]

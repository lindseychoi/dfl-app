"""The training population and labels, under the real shared/trash-definition.json."""
import pandas as pd
import pytest

from training.dataset import (FEATURES, load_catalog, load_training_set, load_unknowns, population_summary,
                              unknown_reason)

HEADER = ("OBJECT_NAME,OBJECT_ID,NORAD_CAT_ID,OBJECT_TYPE,OPS_STATUS_CODE,OWNER,LAUNCH_DATE,LAUNCH_SITE,"
          "DECAY_DATE,PERIOD,INCLINATION,APOGEE,PERIGEE,RCS,DATA_STATUS_CODE,ORBIT_CENTER,ORBIT_TYPE")
# name, object id, norad, type, status, decay date, period, inclination, apogee, perigee, orbit center
ROWS = [
    ("FENGYUN 1C DEB", "1999-025AB", 1001, "DEB", "", "", "101.0", "98.6", "880", "830", "EA"),
    ("SL-16 R/B", "1990-001B", 1002, "R/B", "", "", "100.2", "71.0", "850", "820", "EA"),
    ("ENVISAT", "2002-009A", 27386, "PAY", "-", "", "100.2", "98.2", "766", "764", "EA"),
    ("STARLINK-1007", "2019-074A", 44713, "PAY", "+", "", "95.6", "53.0", "550", "548", "EA"),
    ("SPARE SAT", "2010-001A", 1005, "PAY", "S", "", "1436.1", "0.1", "35790", "35780", "EA"),
    ("OLD PAYLOAD", "1975-001A", 1006, "PAY", "", "", "100.0", "99.0", "800", "790", "EA"),
    ("MYSTERY", "2020-001X", 1007, "UNK", "", "", "95.0", "51.6", "420", "410", "EA"),
    ("DECAYED DEB", "1999-025ZZ", 1008, "DEB", "", "2010-01-01", "90.0", "98.6", "200", "190", "EA"),
    ("LUNAR ORBITER", "2019-001A", 1009, "PAY", "+", "", "120.0", "90.0", "100", "100", "MO"),
    ("NO ORBIT DATA", "2021-001A", 1010, "PAY", "+", "", "", "", "", "", "EA"),
]
GOOD_DEBRIS = ("GOOD DEB", "2020-001A", 2001, "DEB", "", "", "95", "45", "450", "400", "EA")


def write_catalog(path, rows):
    lines = [HEADER] + [
        f"{name},{oid},{norad},{kind},{ops},,,,{decay},{period},{incl},{apo},{peri},,,{center},"
        for name, oid, norad, kind, ops, decay, period, incl, apo, peri, center in rows
    ]
    path.write_text("\n".join(lines) + "\n")
    return path


def variant(**changes):
    """GOOD_DEBRIS with some fields replaced, by position name."""
    fields = ["name", "oid", "norad", "kind", "ops", "decay", "period", "incl", "apo", "peri", "center"]
    row = dict(zip(fields, GOOD_DEBRIS))
    row.update(changes)
    return tuple(row[f] for f in fields)


@pytest.fixture
def catalog_csv(tmp_path):
    return write_catalog(tmp_path / "satcat.csv", ROWS)


def by_name(df):
    return df.set_index("OBJECT_NAME")


def test_catalog_keeps_only_objects_in_earth_orbit(catalog_csv):
    names = set(load_catalog(catalog_csv)["OBJECT_NAME"])
    assert "DECAYED DEB" not in names
    assert "LUNAR ORBITER" not in names
    assert "NO ORBIT DATA" in names  # kept for the table, never trained on


@pytest.mark.parametrize("name, label, kind", [
    ("FENGYUN 1C DEB", "trash", "debris"),
    ("SL-16 R/B", "trash", "rocket body"),
    ("ENVISAT", "trash", "dead payload"),
    ("STARLINK-1007", "not trash", "working payload"),
    ("SPARE SAT", "not trash", "working payload"),
])
def test_labels_follow_the_trash_definition(catalog_csv, name, label, kind):
    row = by_name(load_catalog(catalog_csv)).loc[name]
    assert row["label"] == label
    assert row["kind"] == kind


@pytest.mark.parametrize("name", ["OLD PAYLOAD", "MYSTERY"])
def test_blank_status_payloads_and_unknown_types_are_unlabeled(catalog_csv, name):
    row = by_name(load_catalog(catalog_csv)).loc[name]
    assert pd.isna(row["label"])
    assert pd.isna(row["kind"])


def test_derived_columns(catalog_csv):
    catalog = by_name(load_catalog(catalog_csv))
    assert catalog.loc["FENGYUN 1C DEB", "launch_group"] == "1999-025"
    assert catalog.loc["FENGYUN 1C DEB", "launch_year"] == 1999
    assert catalog.loc["STARLINK-1007", "is_starlink"]
    assert not catalog.loc["ENVISAT", "is_starlink"]
    assert not catalog.loc["NO ORBIT DATA", "has_features"]


def test_training_set_is_labeled_rows_with_all_features(catalog_csv):
    data = load_training_set(catalog_csv)
    assert set(data["OBJECT_NAME"]) == {"FENGYUN 1C DEB", "SL-16 R/B", "ENVISAT", "STARLINK-1007", "SPARE SAT"}
    assert data[FEATURES].notna().all().all()
    assert by_name(data)["is_trash"].to_dict() == {
        "FENGYUN 1C DEB": 1, "SL-16 R/B": 1, "ENVISAT": 1, "STARLINK-1007": 0, "SPARE SAT": 0}


def test_unknowns_are_the_rows_the_model_scores(catalog_csv):
    assert set(load_unknowns(catalog_csv)["OBJECT_NAME"]) == {"OLD PAYLOAD", "MYSTERY"}


# ---- Input rules (shared with the Express parser) ------------------------------------------------------------

def test_padded_codes_read_like_trimmed_ones(tmp_path):
    path = write_catalog(tmp_path / "padded.csv", [variant(kind=" DEB ", center=" EA ", oid=" 2020-001A ")])
    data = load_training_set(path)
    assert len(data) == 1
    assert data.loc[0, "kind"] == "debris"
    assert data.loc[0, "launch_group"] == "2020-001"


def test_duplicate_norad_ids_are_rejected(tmp_path):
    path = write_catalog(tmp_path / "dupes.csv", [GOOD_DEBRIS, variant(oid="2021-002B")])
    with pytest.raises(ValueError, match="repeats"):
        load_training_set(path)


@pytest.mark.parametrize("norad", ["0", "-5", "12a", ""])
def test_malformed_norad_ids_are_rejected(tmp_path, norad):
    path = write_catalog(tmp_path / "ids.csv", [variant(norad=norad)])
    with pytest.raises(ValueError, match="positive integer"):
        load_catalog(path)


@pytest.mark.parametrize("change", [
    {"peri": "inf"}, {"period": "0"}, {"incl": "181"}, {"apo": "300"}, {"peri": "-1", "apo": "10"},
])
def test_impossible_orbits_are_neither_trained_on_nor_scored(tmp_path, change):
    labeled = variant(**change)
    unknown = variant(name="UNKNOWN", norad=2002, kind="UNK", oid="2020-001B", **change)
    path = write_catalog(tmp_path / "bad.csv", [labeled, unknown])
    assert load_training_set(path).empty
    assert load_unknowns(path).empty
    summary = population_summary(path)
    assert summary["labeled"]["invalidOrbitValues"] == 1
    assert summary["unknown"]["invalidOrbitValues"] == 1


@pytest.mark.parametrize("oid", ["", "2020-1A", "ABCD-001A", "2020-001-A"])
def test_malformed_designators_are_left_out_of_training_and_counted(tmp_path, oid):
    path = write_catalog(tmp_path / "groups.csv", [variant(oid=oid)])
    assert load_training_set(path).empty
    assert population_summary(path)["labeled"]["invalidLaunchGroup"] == 1


def test_unknown_reasons_are_disjoint():
    frame = pd.DataFrame({"OBJECT_TYPE": ["PAY", "PAY", "UNK", "TBA"], "OPS_STATUS_CODE": ["", "?", "", ""]})
    assert unknown_reason(frame).tolist() == [
        "payloadBlankStatus", "payloadUnrecognizedStatus", "unknownType", "otherType"]


def test_population_summary_blocks_add_up(catalog_csv):
    summary = population_summary(catalog_csv)
    labeled, unknown = summary["labeled"], summary["unknown"]
    assert labeled["total"] == sum(v for k, v in labeled.items() if k != "total")
    assert unknown["total"] == sum(v for k, v in unknown.items() if k != "total")
    assert summary["inEarthOrbit"] == labeled["total"] + unknown["total"]


def test_frozen_snapshot_counts_match_the_data_report():
    data = load_training_set()
    assert len(data) == 33_345
    assert data["label"].value_counts().to_dict() == {"not trash": 17_294, "trash": 16_051}
    assert data["NORAD_CAT_ID"].is_unique
    assert len(load_unknowns()) == 1_452
    summary = population_summary()
    assert summary["labeled"]["missingOrbitValues"] + summary["unknown"]["missingOrbitValues"] == 344

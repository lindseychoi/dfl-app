"""Which SATCAT rows the model learns from, and their labels.

One definition shared by the EDA script, the training script and the tests, so they always use the same rows.
The trash rule itself lives in shared/trash-definition.json, which the Express seed also reads.

Input rules (the Express parser in backend/src/app/services/catalog.service.ts should match them):
  - Every field is trimmed, so padded codes such as " DEB " read the same as "DEB".
  - NORAD IDs must be positive integers and unique across the file; a conflict raises ValueError rather than
    letting one object count twice or land in two folds.
  - The launch group comes from a well-formed international designator (YYYY-NNN plus piece letters).
    Labeled objects without one are left out of training and counted separately.
  - Orbital values must be present (missing) and inside the supported domain (malformed); see valid_orbit().
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

REPO = Path(__file__).resolve().parents[2]
DEFINITION_PATH = REPO / "shared" / "trash-definition.json"
SNAPSHOT_PATH = REPO / "ml" / "data" / "satcat-2026-11-03.csv"

# The only model inputs. Names, IDs, type and status are never features: type and status are the answer,
# and debris names contain "DEB".
FEATURES = ["PERIGEE", "APOGEE", "INCLINATION", "PERIOD"]

# What each labeled object is, for recall by kind. Display names for the catalog's trash types.
TYPE_KINDS = {"DEB": "debris", "R/B": "rocket body"}
KINDS = ["debris", "rocket body", "dead payload", "working payload"]

LAUNCH_GROUP_PATTERN = r"^(\d{4}-\d{3})[A-Z]*$"

# Why the catalog can't label an object; report keys. Every unknown falls in exactly one bucket.
UNKNOWN_REASONS = ["payloadBlankStatus", "payloadUnrecognizedStatus", "unknownType", "otherType"]


def load_definition(path=DEFINITION_PATH):
    return json.loads(Path(path).read_text())


def valid_orbit(frame):
    """True where all four orbital values are finite and physically consistent: perigee at or above the
    surface, apogee at or above perigee, inclination 0-180 degrees, positive period. Missing values are
    invalid too; `has_features` separates missing from malformed."""
    values = frame[FEATURES].to_numpy(dtype=float)
    with np.errstate(invalid="ignore"):
        finite = np.isfinite(values).all(axis=1)
        perigee, apogee, inclination, period = values.T
        consistent = (perigee >= 0) & (apogee >= perigee) & (inclination >= 0) & (inclination <= 180) & (period > 0)
    return pd.Series(finite & consistent, index=frame.index)


def unknown_reason(frame):
    """Why the catalog gives no label: a payload with a blank status, a payload with a status code the rule
    doesn't recognize, object type UNK, or any other type. Meant for rows whose label is missing."""
    kind, ops = frame["OBJECT_TYPE"], frame["OPS_STATUS_CODE"]
    is_payload = kind == "PAY"
    return pd.Series(np.select([is_payload & (ops == ""), is_payload, kind == "UNK"], UNKNOWN_REASONS[:3],
                               default=UNKNOWN_REASONS[3]), index=frame.index)


def read_satcat(path=SNAPSHOT_PATH):
    """The raw CSV as trimmed strings, with NORAD IDs checked for format and uniqueness."""
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    df = df.apply(lambda column: column.str.strip())
    ids = df["NORAD_CAT_ID"]
    malformed = ids[~ids.str.fullmatch(r"\d+") | (ids.str.lstrip("0") == "")]
    if not malformed.empty:
        raise ValueError(f"NORAD_CAT_ID must be a positive integer; got {malformed.head(5).tolist()}")
    numeric = ids.astype("int64")
    duplicates = numeric[numeric.duplicated(keep=False)]
    if not duplicates.empty:
        raise ValueError(f"NORAD_CAT_ID repeats, so one object could count twice: {sorted(set(duplicates))[:5]}")
    df["NORAD_CAT_ID"] = numeric
    return df


def load_catalog(path=SNAPSHOT_PATH, definition_path=DEFINITION_PATH):
    """Every object in Earth orbit (no decay date, orbit center EA), with these columns added:

    label         'trash' | 'not trash' | missing (unknown; see unknown_reason())
    kind          'debris' | 'rocket body' | 'dead payload' | 'working payload' | missing (unknown)
    launch_group  the international designator without its piece letters (1999-025A -> 1999-025), or missing
                  when the designator is malformed; pieces of one launch or breakup share it, so the
                  train/test split groups by it
    launch_year   from the designator
    is_starlink   for reporting results without Starlink; never a feature
    has_features  all four orbital values present
    valid_orbit   present and inside the supported domain; only these rows are trained on or scored
    """
    definition = load_definition(definition_path)
    df = read_satcat(path)
    orbit = df[(df["DECAY_DATE"] == "") & (df["ORBIT_CENTER"] == "EA")].copy()
    for feature in FEATURES:
        orbit[feature] = pd.to_numeric(orbit[feature], errors="coerce")  # blanks become NaN

    kind, ops = orbit["OBJECT_TYPE"], orbit["OPS_STATUS_CODE"]
    is_payload = kind == "PAY"
    trash_type = kind.isin(definition["trashTypes"])
    dead_payload = is_payload & ops.isin(definition["deadPayloadStatus"])
    working_payload = is_payload & ops.isin(definition["workingPayloadStatus"])

    orbit["label"] = pd.Series(
        np.select([trash_type | dead_payload, working_payload], ["trash", "not trash"], default=None),
        index=orbit.index)
    orbit["kind"] = pd.Series(
        np.select([trash_type, dead_payload, working_payload],
                  [kind.map(TYPE_KINDS).fillna(kind.str.lower()), "dead payload", "working payload"],
                  default=None),
        index=orbit.index)
    orbit["launch_group"] = orbit["OBJECT_ID"].str.extract(LAUNCH_GROUP_PATTERN, expand=False)
    orbit["launch_year"] = pd.to_numeric(orbit["launch_group"].str.slice(0, 4), errors="coerce").astype("Int64")
    orbit["is_starlink"] = orbit["OBJECT_NAME"].str.upper().str.startswith("STARLINK")
    orbit["has_features"] = orbit[FEATURES].notna().all(axis=1)
    orbit["valid_orbit"] = valid_orbit(orbit)
    return orbit.reset_index(drop=True)


def load_training_set(path=SNAPSHOT_PATH, definition_path=DEFINITION_PATH):
    """Labeled in-orbit objects with a valid orbit and launch group, plus `is_trash` (1 = trash, the positive
    class)."""
    catalog = load_catalog(path, definition_path)
    keep = catalog["label"].notna() & catalog["valid_orbit"] & catalog["launch_group"].notna()
    data = catalog[keep].reset_index(drop=True)
    data["is_trash"] = (data["label"] == "trash").astype(int)
    return data


def load_unknowns(path=SNAPSHOT_PATH, definition_path=DEFINITION_PATH):
    """In-orbit objects the catalog can't label but the model can score (a valid orbit)."""
    catalog = load_catalog(path, definition_path)
    return catalog[catalog["label"].isna() & catalog["valid_orbit"]].reset_index(drop=True)


def population_summary(path=SNAPSHOT_PATH, definition_path=DEFINITION_PATH):
    """How the snapshot narrows to the training and scoring populations, with each exclusion counted once.
    The counts in each block add up to the line above them."""
    raw = read_satcat(path)
    catalog = load_catalog(path, definition_path)
    labeled = catalog["label"].notna()
    missing = ~catalog["has_features"]
    malformed = catalog["has_features"] & ~catalog["valid_orbit"]
    no_group = catalog["valid_orbit"] & catalog["launch_group"].isna()
    unknown = ~labeled
    return {
        "snapshotRows": len(raw),
        "inEarthOrbit": len(catalog),
        "labeled": {
            "total": int(labeled.sum()),
            "training": int((labeled & catalog["valid_orbit"] & catalog["launch_group"].notna()).sum()),
            "missingOrbitValues": int((labeled & missing).sum()),
            "invalidOrbitValues": int((labeled & malformed).sum()),
            "invalidLaunchGroup": int((labeled & no_group).sum()),
        },
        "unknown": {
            "total": int(unknown.sum()),
            "scoreable": int((unknown & catalog["valid_orbit"]).sum()),
            "missingOrbitValues": int((unknown & missing).sum()),
            "invalidOrbitValues": int((unknown & malformed).sum()),
        },
    }

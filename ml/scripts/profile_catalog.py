"""Print what's in a CelesTrak SATCAT CSV, to check the trash definition before training.

Run: python scripts/profile_catalog.py data/satcat-YYYY-MM-DD.csv
"""
import sys

import pandas as pd

FEATURES = ["PERIGEE", "APOGEE", "INCLINATION", "PERIOD"]
# CelesTrak operational status codes for payloads.
OPS_STATUS = {
    "+": "operational",
    "-": "nonoperational",
    "P": "partially operational",
    "B": "backup",
    "S": "spare",
    "X": "extended mission",
    "D": "decayed",
    "?": "unknown",
}


def section(title, counts):
    print(f"\n{title}")
    for key, n in counts.items():
        print(f"  {key!s:<28} {n:>7,}")


def main(path):
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    print(f"File: {path}  ({len(df):,} rows)")

    decayed = df["DECAY_DATE"] != ""
    section("Decayed vs not", {"decayed": decayed.sum(), "not decayed": (~decayed).sum()})
    section("Orbit center (not decayed)", df.loc[~decayed, "ORBIT_CENTER"].replace("", "(blank)").value_counts())

    orbit = df[~decayed & (df["ORBIT_CENTER"] == "EA")].copy()
    print(f"\nIn Earth orbit: {len(orbit):,}")
    section("Object type (in orbit)", orbit["OBJECT_TYPE"].value_counts())

    payloads = orbit[orbit["OBJECT_TYPE"] == "PAY"]
    status = payloads["OPS_STATUS_CODE"].map(lambda c: f"{c or '(blank)'} {OPS_STATUS.get(c, '')}".strip())
    section("Payload operational status (in orbit)", status.value_counts())

    for feature in FEATURES:
        orbit[feature] = pd.to_numeric(orbit[feature].replace("", None), errors="coerce")
    section("Missing orbital values (in orbit)", orbit[FEATURES].isna().sum())
    section("Data status code (in orbit)", orbit["DATA_STATUS_CODE"].replace("", "(blank)").value_counts())

    # Definition C, with every payload status that isn't clearly alive or dead treated as unknown.
    working = {"+", "P", "B", "S", "X"}
    kind = orbit["OBJECT_TYPE"]
    ops = orbit["OPS_STATUS_CODE"]
    label = pd.Series("unknown", index=orbit.index)
    label[kind.isin(["DEB", "R/B"])] = "trash"
    label[(kind == "PAY") & (ops == "-")] = "trash"
    label[(kind == "PAY") & ops.isin(working)] = "not trash"
    has_features = orbit[FEATURES].notna().all(axis=1)
    section("Definition C labels (in orbit)", label.value_counts())
    section("...of which have all 4 orbital values", label[has_features].value_counts())

    groups = orbit["OBJECT_ID"].str.slice(0, 8)
    sizes = groups.value_counts()
    print(f"\nLaunch groups (in orbit): {len(sizes):,}")
    section("Largest launch groups (breakups and big constellations)", sizes.head(8))

    print(f"\nIn-orbit rows as CSV: {orbit.to_csv(index=False).__len__() / 1e6:.1f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])

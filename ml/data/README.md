# Data in this repo

Every data file the app or the model reads: where it came from, what's in it, and what uses it. Counts were taken from the files themselves on Nov 22, 2026.

## At a glance

| File | Source | Downloaded | Size | Used by |
|---|---|---|---|---|
| `ml/data/satcat-2026-11-03.csv` | CelesTrak SATCAT (the full satellite catalog) | Nov 3, 2026 | 6.8 MB, 71,231 rows | Seed → `objects` in Mongo (Data, Overview, labels); training; profiling; backend tests |
| `ml/data/gp-2026-11-15/*.json` | CelesTrak GP element sets, 4 groups | Nov 15, 2026 | 8.2 MB, 19,572 records | Seed → `objects.orbit` (globe positions only); backend tests |
| `shared/trash-definition.json` | Written by the team | n/a | 193 bytes | Backend labeling (and the training script, once fixed) |
| `frontend/public/data/coastlines.json` | Natural Earth 1:110m coastlines | Nov 5, 2026 | 140 KB, 134 lines | Coastline outlines on the globe |
| `resources/01_histograms.png`, `02_boxplots.png`, `03_scatter.png` | Exploratory charts made from the SATCAT snapshot | Nov 17, 2026 | 0.8 MB | The deliverable report only; the app doesn't read them |

None of these are fetched at runtime. They were each downloaded once and committed, so everyone trains on and demos the same data. The live pull (plan.md §9, step 2b) will refresh the database from CelesTrak, but it won't change these files.

## How the data flows

```
satcat-2026-11-03.csv ──┐
                        ├─ npm run seed ─→ Mongo `objects` (one doc per NORAD ID)
trash-definition.json ──┤                     │
gp-2026-11-15/*.json ───┘                     ├─ GET /objects         → Data grid
                                              ├─ GET /summary         → Overview tiles
                                              └─ GET /objects/orbits  → Categorize page (globe):
                                                                          orbit.worker.ts runs SGP4
coastlines.json ──────────────────────────────────────────────────────→  (satellite.js) every 5 s

satcat-2026-11-03.csv ─→ ml/training/train.py ─→ ml/models/ (v1 release: model, report.json, manifest)
                     └─→ ml/scripts/profile_catalog.py (prints counts)
```

---

## Why these sources

**CelesTrak.** It publishes the catalog and orbital elements openly, with no account, so the data and anything built from it can be shown in a class demo. See plan.md §3, "Why CelesTrak".

**Frozen files, not live downloads.** Training needs a fixed dataset so results can be reproduced and `report.json` can name the exact file. CelesTrak also asks clients to download about once per update (every 2 hours) and may block heavy users. The app never calls CelesTrak from the browser or on page load.

**Where they were downloaded from:**
- SATCAT: `https://celestrak.org/pub/satcat.csv`
- GP groups: `https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=json`, with the groups `active`, `fengyun-1c-debris`, `cosmos-2251-debris` and `iridium-33-debris`

---

## `satcat-2026-11-03.csv`: the satellite catalog

**What it is.** CelesTrak's SATCAT: one row for every object ever cataloged since Sputnik in 1957, including the ones that have decayed. It includes payloads (satellites), rocket bodies, debris and unknowns. It has each object's orbit **shape** (perigee, apogee, inclination, period) but not its **position**. That's why the globe needs the GP files below.

**Added:** Nov 4, 2026 (commit `0c66494`). The date in the file name is the download date, and the seed reads it from the name as the catalog's "as of" date.

### Columns

All 17 CelesTrak columns, in file order. Blank counts are out of 71,231 rows.

| Column | Meaning | Values in this file | Blank |
|---|---|---|---|
| `OBJECT_NAME` | Catalog name, e.g. `ENVISAT`, `FENGYUN 1C DEB` | 29,823 distinct names. Debris names contain `DEB`, so names must never be a model feature. | 0 |
| `OBJECT_ID` | International designator: launch year, launch number, piece letter (`2002-009A`) | Unique per row | 0 |
| `NORAD_CAT_ID` | NORAD catalog number, the object's ID everywhere in the app | Unique, 1 to 101,259. Values over 99,999 are why the GP files are JSON, not TLE. | 0 |
| `OBJECT_TYPE` | `PAY` payload, `R/B` rocket body, `DEB` debris, `UNK` unknown | DEB 35,943 · PAY 28,201 · R/B 6,922 · UNK 165 | 0 |
| `OPS_STATUS_CODE` | Operational status: `+` operational, `-` nonoperational, `P` partially operational, `B` backup, `S` spare, `X` extended mission, `D` decayed, `?` unknown | D 35,772 · + 16,978 · - 1,492 · P 414 · B 24 · X 16 · S 5 | 16,530 |
| `OWNER` | Owner or country code (`US`, `PRC`, `CIS`, ...) | 130 codes | 0 |
| `LAUNCH_DATE` | `YYYY-MM-DD` | 1957-10-04 to 2026-11-02 | 0 |
| `LAUNCH_SITE` | Launch site code, e.g. `AFETR` Cape Canaveral, `AFWTR` Vandenberg, `TYMSC` Baikonur, `PLMSC` Plesetsk, `TAISC` Taiyuan, `FRGUI` Kourou | 38 codes | 0 |
| `DECAY_DATE` | Re-entry date. Blank means still up. | 1957-12-01 to 2026-11-03 | 35,459 |
| `PERIOD` | Minutes per orbit | 85.4 to 486,100 (median 93.9) | 2,052 |
| `INCLINATION` | Degrees of tilt from the equator | 0.01 to 150.94 (median 70.0) | 2,064 |
| `APOGEE` | Highest point, km above the surface | 46 to 4,082,876 (median 466) | 2,052 |
| `PERIGEE` | Lowest point, km above the surface | 5 to 296,744 (median 444) | 2,052 |
| `RCS` | Radar cross-section in m², a rough size indicator | 0.0001 to 928.31 | 38,300 |
| `DATA_STATUS_CODE` | Why orbit data is missing: `NEA` no elements available, `NIE` no initial elements | NEA 1,125 · NIE 251 | 69,855 |
| `ORBIT_CENTER` | What it orbits: `EA` Earth, `SU` Sun, `MO` Moon, `MA` Mars, `VE` Venus, `EM` Earth–Moon barycenter, `EL1` Earth L1, `SS` leaving the solar system. A number means docked to that NORAD ID (`25544` is the ISS). | EA 70,803 · SU 204 · MO 103 · others under 35 each | 0 |
| `ORBIT_TYPE` | `ORB` orbiting, `IMP` impacted / re-entered, `LAN` landed, `DOC` docked | ORB 35,446 · IMP 35,332 · LAN 439 · DOC 14 | 0 |

Things to know about these values:
- The four model inputs are `PERIGEE`, `APOGEE`, `INCLINATION` and `PERIOD`. They're blank together for 2,052 rows. Another 12 rows have the other three but no inclination.
- The extreme values (apogees in the millions of km, periods in the hundreds of thousands of minutes) are deep-space and lunar objects. The app's "in orbit" filter (`ORBIT_CENTER` = `EA`) drops most of them.
- A blank `OPS_STATUS_CODE` on a payload usually means an old object (almost all launched before 2000) whose status was never recorded. The trash rule treats it as **unknown**.

### What the app derives from it

`parseSatcat` in `backend/src/app/services/catalog.service.ts` turns each row into one document in Mongo's `objects` collection:
- **Kept as is:** every column, converted to numbers and dates, with `null` for blanks. A blank `OBJECT_TYPE` would become `UNK`; this file has none.
- **Added:** these derived fields.

| Field | Rule |
|---|---|
| `inOrbit` | No decay date and `ORBIT_CENTER` = `EA` |
| `hasOrbitalValues` | All four model inputs present |
| `launchGroup` | `OBJECT_ID` without the piece letter (`2002-009`). Every piece from one launch or breakup shares it, which is what the train/test split must group by. |
| `regime` | LEO / MEO / GEO / HEO from perigee and apogee (`regimeFor`, using ESA's altitude bands) |
| `label` | `trash`, `not_trash` or `null` (unknown), from `shared/trash-definition.json` |

The load is strict. A missing column, a duplicate NORAD ID, or a value that should be a number or date but isn't fails the whole file instead of loading it half-right.

### Counts the app and the plan rely on

From `ml/scripts/profile_catalog.py` (plan.md §4):
- **35,141** objects in Earth orbit: 20,253 payloads, 12,534 debris, 2,301 rocket bodies, 53 unknown.
- Labels in orbit: **17,354 not trash · 16,295 trash · 1,492 unknown**.
- **Starlink is 64%** of the not-trash objects (11,182).
- The biggest launch group is Fengyun-1C (`1999-025`), with 2,316 debris pieces. This is why a random train/test split leaks: pieces from one breakup land in both sets.
- 332 in-orbit objects have no orbital values, so they're never trained on or scored.

### Who reads it

| Reader | How |
|---|---|
| `backend/src/scripts/seed.ts` | `npm run seed`: loads it into `objects` and records a `seed` snapshot. The file name is hard-coded in `CATALOG_FILE`. Skipped if `objects` already has data, unless run with `--force`. |
| `backend/src/app/services/catalog.service.spec.ts` | Checks that parsing this file reproduces the counts above |
| `ml/scripts/profile_catalog.py` | Prints counts by orbit, type, status and label |
| `ml/training/` (`dataset.py` picks the rows; run with `make train`) | Training data, always this file. Uses the same rows as the app (in Earth orbit, all four orbital values) and the same labels (`shared/trash-definition.json`); unknowns are predicted, not trained on. |

---

## `gp-2026-11-15/`: orbital elements for the globe

**What it is.** CelesTrak's General Perturbations (GP) element sets: each object's current orbit, specific enough to compute where it is right now. They're stored in JSON (OMM format), one record per object, exactly as CelesTrak published them. **Added:** Nov 15, 2026 (commit `b0ad1a4`).

| File | CelesTrak group | Records | Not in the SATCAT | Element dates (UTC) |
|---|---|---|---|---|
| `active.json` | Active satellites | 16,894 (11,188 Starlink) | 81 | Oct 22 to Nov 16 |
| `fengyun-1c.json` | Fengyun-1C debris (2007 anti-satellite test) | 1,988 | 0 | Oct 18 to Nov 15 |
| `cosmos-2251.json` | Cosmos 2251 debris (2009 collision) | 581 | 0 | Oct 29 to Nov 15 |
| `iridium-33.json` | Iridium 33 debris (2009 collision) | 109 | 0 | Oct 30 to Nov 15 |

- **No overlaps:** each NORAD ID is in exactly one group.
- **81 not loaded:** these active satellites launched after the Nov 3 SATCAT snapshot, so they have no catalog row. The seed skips them, which leaves **19,491** objects with positions.

**Fields in each record:** `OBJECT_NAME`, `OBJECT_ID`, `NORAD_CAT_ID`, `EPOCH`, `MEAN_MOTION`, `ECCENTRICITY`, `INCLINATION`, `RA_OF_ASC_NODE`, `ARG_OF_PERICENTER`, `MEAN_ANOMALY`, `BSTAR`, `MEAN_MOTION_DOT`, `MEAN_MOTION_DDOT`, `ELEMENT_SET_NO`, `REV_AT_EPOCH`, `EPHEMERIS_TYPE`, `CLASSIFICATION_TYPE`. That last one is the US government's security marking: `U` (unclassified) on every record here.

**How it's used:**
1. **Seed:** `parseGp` checks each record and `applyOrbits` stores it on its object as `orbit: { elements, epoch, group }`. This is recorded as an `orbits` snapshot, so Overview's "catalog as of" date still shows the SATCAT's date. The folder name is hard-coded in `ORBITS_DIR` in `seed.ts`, and each file name must match a group in `space-object.model.ts`.
2. **The page:** `GET /objects/orbits` returns the elements, and `orbit.worker.ts` (satellite.js, SGP4) turns them into positions every 5 seconds. The object card shows the group as "Source".
3. **The model never sees these files.** They're for the globe only.

Limits to know:
- **Coverage gap:** CelesTrak only publishes bulk GP groups for active satellites and a few debris events. About 13,600 in-orbit trash objects (most debris, all rocket bodies, dead satellites) have no public position, so the globe shows about 14% trash against 46% in the catalog.
- **Unknowns are approximated:** almost none of the 1,492 unknowns have GP data. `/objects/orbits` places the 1,447 with orbital values on an orbit built from their catalog shape, with made-up orientation. These positions are computed per request and never stored, and the page says they're approximate.
- **Elements go stale:** predicted positions drift by kilometers a day. Refresh them with a pull before the demo.

---

## `shared/trash-definition.json`: the trash rule

```json
{
  "definition": "Debris, rocket bodies and nonoperational payloads",
  "trashTypes": ["DEB", "R/B"],
  "deadPayloadStatus": ["-"],
  "workingPayloadStatus": ["+", "P", "B", "S", "X"]
}
```

**Added:** Nov 6, 2026 (commit `3514d93`).
- **What it decides:** how a catalog row's `OBJECT_TYPE` and `OPS_STATUS_CODE` turn into a label. Debris and rocket bodies are trash. Payloads are trash if nonoperational and not trash if working. Everything else is unknown: `UNK`, a blank status, or `D` / `?`.
- **Why it's one file:** the backend and the training script should label the same way, so neither should hard-code the rule.
- **Who reads it:**
  - `catalog.service.ts` loads it at startup and fails if a list is malformed.
  - `ml/training/dataset.py` reads it for training labels. The ML service deploys with `ml/` as its root, so it needs a copy of `shared/` before Admin-page training runs on Heroku (plan.md §9, step 9).
  - `profile_catalog.py` still hard-codes its own version.
- **Changing it:** edit the file, then run `npm run seed -- --force` to relabel every object.

---

## `frontend/public/data/coastlines.json`: globe outlines

**What it is.** Natural Earth's 1:110m coastline dataset (`ne_110m_coastline`), as GeoJSON: 134 lines, 5,128 points, longitude/latitude in WGS 84 (`CRS84`). Natural Earth is **public domain**, so no attribution or license is required. **Added:** Nov 5, 2026 (commit `b7d7041`).

**How it's used:** the page fetches it from `data/coastlines.json` and draws each line as a cyan outline, raised 2 km so straight segments don't dip under the globe. It's the only map data on the globe: there are no map tiles, accounts or tokens.

---

## `resources/01–03_*.png`: exploratory charts

Histograms, box plots and a scatter plot of the SATCAT snapshot, made for the Deliverable 1 report (commit `6f1fe69`, Nov 17). The script that made them isn't in the repo, so they can't be regenerated from here. The app doesn't use them.

---

## Data that isn't in the repo

| What | Where it lives | Notes |
|---|---|---|
| `objects`, `snapshots` collections | Shared MongoDB Atlas database | Built from the files above by the seed (Nov 15: 71,231 objects, 19,491 with positions). Pulls update them later. |
| `categorizations` collection | Mongo, planned | Runs from the Categorize dialog (plan.md §3) |
| Trained models + reports | v1 committed in `ml/models/` (trained Nov 29); later versions in Mongo `trainingRuns` / `modelFiles` | v1 is the fallback, trained from the terminal. Later versions are trained from the Admin page, always on the Nov 3 snapshot (plan.md §4, "Training design"). |
| Live pull downloads | Nowhere | A pull parses CelesTrak's files straight into Mongo. Raw files aren't kept. |

## Replacing a snapshot

To move to a newer catalog or newer GP elements:
1. **Download** from the URLs above. Name the files `satcat-YYYY-MM-DD.csv` and `gp-YYYY-MM-DD/<group>.json` with the download date, because the seed reads the date from the name.
2. **Update the paths** in `backend/src/scripts/seed.ts` (`CATALOG_FILE`, `ORBITS_DIR`) and `catalog.service.spec.ts`, and add the new names to the `ml/data` allowlist in `.gitignore`. Everything else in this folder is ignored.
3. **Re-profile:** run `python ml/scripts/profile_catalog.py ml/data/satcat-YYYY-MM-DD.csv`. Update the expected counts in the spec, plan.md §4 and the tables here.
4. **Reload** with `npm run seed -- --force`. This overwrites the shared database for everyone, so tell the team first.
5. **Retrain** if the SATCAT changed. A model's `report.json` names the file it trained on, so an old model and a new snapshot don't match.

Delete the old files once nothing points at them.

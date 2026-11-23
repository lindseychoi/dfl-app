# Is It Trash: Project Plan

A web app that categorizes objects in Earth orbit as **TRASH** or **NOT TRASH** from their orbit alone, demoed in front of a class.

## Status

| | |
|---|---|
| **Done** | Phase 0 styled skeleton · data profiled · training snapshot frozen in the repo · step 2a: seed, `/objects*`, `/summary`, backend tests, shared database seeded · frozen GP elements, so the globe has positions |
| **Next** | Backend (Forrest): step 2b, the live pull. Frontend: the Data page (step 3) and Overview (step 4), since `/objects` and `/summary` exist. |
| **Waiting on** | Nothing for the frontend |
| **Later, as a team** | Training the model (§4, "For the team training session") |

**How to read this plan:** §1–2 are the what and why. §3–6 are the design (data, model, API, frontend). §9 is the build checklist and points back to the design sections. The wireframes in §6 use **sample numbers**; real values come from the data.

---

## 1. Goal

The demo has to:
- work reliably live
- show the data it was trained on (table)
- show the results honestly (findings / report)
- have a memorable visual moment (globe)
- read as polished, staff-engineer-level work

### Pages

| Page | Purpose |
|---|---|
| Login | Sign in (existing auth) |
| Overview | Landing page after login: catalog and model summary, recent categorizations |
| Globe | Cesium globe of objects with public positions, plus an altitude × inclination chart toggle. The object card opens the **Categorize** dialog: pick a catalog object (or the selected one) or enter an orbit, and get a verdict. |
| Data | AG Grid table of every in-orbit object with its label and prediction |
| Findings | The report: metrics, baseline, errors, limitations |

---

## 2. Decisions so far

### Product and design
| Topic | Decision |
|---|---|
| Look | First mockup's style (dark, starfield, glass, cyan/violet glow), **with more detail, not less** |
| Layout | Keep the **sidebar** and panels |
| Mockup improvements | All five: real content, richer verdict, fuller sidebar, finer detail, domain-specific wording |
| Globe | **Real positions** from CelesTrak GP groups (active satellites + 3 debris events). Unknowns, which have none, are **approximated** from their orbit shape and labeled as such (§6, Globe notes). |
| Chart | **Altitude × inclination** scatter of all in-orbit objects, as a **toggle on the Globe page** |
| Grid | AG Grid, **loaded once in the browser** with pagination (no server-side paging) |

### Data and model
| Topic | Decision |
|---|---|
| Data source | **CelesTrak only** (see §3 for why not Space-Track) |
| What counts as trash | **Debris, spent rocket bodies and dead satellites** (full rule in §4) |
| Training set | **In-orbit objects only** (not decayed, orbiting Earth) |
| Features | **4 orbital values only:** perigee, apogee, inclination, period. **No RCS.** |
| Blank-status payloads | **Unknown** (1,439, mostly launched before 2000). The model makes predictions for them. |
| Partially operational payloads | **Not trash** |
| Objects with no orbital values | Kept in the table, flagged "no orbit data"; never trained on or scored |
| Training data | **One frozen snapshot in the repo,** `ml/data/satcat-2026-11-03.csv`, so the whole team trains on the same file |
| Raw pull storage | **None.** Pulls only update the `objects` collection. |

### Process
| Topic | Decision |
|---|---|
| Build order | **App first, training as a team later.** Pages show catalog labels until a model exists. |
| Database | **One shared Atlas database** for the whole team |
| Pull trigger | Admin button only (scheduled job later if needed) |

---

## 3. Data

### Why not Space-Track
Space-Track's user agreement says:

> "The User agrees not to transfer any data or technical information received from this website… including the analysis of data, to any other entity without prior express approval."

Showing their data (or model predictions built from it) to a professor or classmates counts as transferring it. The agreement also forbids sharing login credentials, so they can't sit in a shared `.env`. Approval is possible through their **Data Requests** page but may not arrive before the demo.

### CelesTrak sources

| Source | Gives us | Used for |
|---|---|---|
| **SATCAT CSV** (full catalog, includes decayed) | NORAD ID, name, object ID (launch), type (PAY / R/B / DEB / UNK), operational status, perigee, apogee, inclination, period, launch and decay dates, orbit center | Data table, training, Findings |
| **GP groups** (current orbital elements) | Positions for: active satellites, Fengyun-1C debris, Iridium 33 debris, Cosmos 2251 debris | Globe only |

- SATCAT has an orbit's **shape**, not its **position**. Placing a dot needs GP data.
- CelesTrak has **no "all objects" GP group**, so the globe can only show active satellites and the 3 debris events. Say so on the page: *"Showing N objects with public CelesTrak elements."*
- **Usage limits:** about one download per update (data updates every 2 hours); clients over ~100 MB/day may be blocked. **Never call CelesTrak from the browser or on page load.**

### Storage
- **Training data:** the frozen snapshot `ml/data/satcat-2026-11-03.csv` (6.8 MB) in the repo. `report.json` names it.
- **App data:** the `objects` collection in the shared Atlas database. Filled once by the **seed** from the same frozen snapshot, then refreshed by **pulls**. Raw files aren't stored.

### Mongo collections

**`objects`**: one document per SATCAT row (~71k), keyed by NORAD ID. Every SATCAT column is kept (the Data page shows the dataset), converted to numbers, dates and `null` for blanks, plus derived fields:
```js
{
  noradId: 27386,               // unique index
  name: 'ENVISAT',
  objectId: '2002-009A',        // international designator
  launchGroup: '2002-009',      // what the train/test split groups by
  type: 'PAY',                  // PAY | R/B | DEB | UNK
  opsStatus: '-',               // raw catalog code
  owner, launchDate, launchSite, decayDate,
  perigee, apogee, inclination, period, rcs, dataStatus, orbitCenter, orbitType,
  inOrbit: true,                // not decayed + orbiting Earth
  hasOrbitalValues: true,       // all 4 model inputs present; false = "no orbit data", never trained on or scored
  regime: 'LEO',                // LEO | MEO | GEO | HEO from perigee/apogee (regimeFor in catalog.service.ts), null without them
  label: 'trash',               // the catalog's answer under the §4 rule: 'trash' | 'not_trash' | null (unknown)
  prediction: { isTrash, confidence, modelVersion, scoredAt },   // empty until there's a model
  disagrees: false,             // label != null && label != prediction
  orbit: { elements, epoch, group },  // only if a CelesTrak GP group covers it
  firstSeenAt, updatedAt        // firstSeenAt powers "N new since model v1"
}
```
- Indexes: `noradId` (unique), `inOrbit`, `label`, `type`, `name`.
- The orbit lives **on the object**, so the globe query is just "objects that have an orbit".

**`snapshots`**: one record per data load (seed or pull): source, status (running / done / failed), start and finish times, rows read / inserted / updated, how many have orbits, error if any.

**`categorizations`**: runs from the Categorize dialog on the Globe (inputs, NORAD ID if picked, result, model version, user, time). Feeds "Recent categorizations" on Overview. Added with the verdicts (§9 step 8).

### The trash rule lives in one file
Express needs the rule to store `label`; the training script needs it to train. Both read **`shared/trash-definition.json`**, so they can't drift apart:
```json
{
  "trashTypes": ["DEB", "R/B"],
  "deadPayloadStatus": ["-"],
  "workingPayloadStatus": ["+", "P", "B", "S", "X"]
}
```
Anything matching neither rule is unknown.

### Getting data in

Both paths use the same code in `backend/src/app/services/catalog.service.ts`, so they parse and label identically:
- `parseSatcat(csv)`: CSV rows → typed documents plus `inOrbit`, `launchGroup`, `label`
- `upsertObjects(docs)`: `bulkWrite` by `noradId`, 1,000 at a time

**Seed** (`npm run seed` in `backend/`): loads the frozen snapshot → `parseSatcat` → `upsertObjects` → writes a snapshot record ("seed: satcat-2026-11-03.csv").
- **Shared-database safety:** if `objects` already has data, the seed skips the catalog unless run with `--force`, so a re-run can't roll everyone back to the Nov 3 file after a newer pull.
- **Globe positions:** the frozen CSV has none, so the seed also loads GP elements frozen in `ml/data/gp-2026-11-15/` (the 4 groups, downloaded once from CelesTrak on Nov 15). It records them as an `orbits` snapshot, so Overview's "catalog as of" date still shows the SATCAT's date. Elements drift by kilometers a day, so refresh them with a pull before the demo.

**Pull** (admin "Pull latest catalog" button), `pullCatalog()`:
```
1. Refuse if the last pull was under 2 hours ago
2. Create a snapshot { status: 'running' }
3. Fetch the SATCAT CSV → parseSatcat → upsertObjects
4. Fetch the 4 GP groups → set objects.orbit; unset it on objects not in this pull
5. Score new or changed objects (once there's a model)
6. Mark the snapshot done, with counts
```
- **Runs in the background:** 71k upserts can take longer than Heroku's 30-second request limit. The route returns **202** with the snapshot ID, and the Data page polls it for progress.
- **GP format: JSON (OMM).** Classic TLE can't hold catalog numbers over 99999, and new objects already exceed that. `satellite.js` 7 reads CelesTrak's JSON format directly, so store each GP record as-is in `orbit.elements` (see the contract in §5).

### Scoring and storing predictions (after training)
Express asks Flask in batches, and Express does all the writing:
```
Express: find in-orbit objects needing a score
  → POST Flask /predict/batch  [{ noradId, perigee, apogee, inclination, period }, …]   (~1,000 per call)
  ← [{ noradId, isTrash, confidence }, …]
  → bulkWrite prediction + disagrees onto each object
```
- Express stays the only Mongo writer; Flask never gets database credentials.
- **When:** after a pull (unscored or changed objects), and after a new model deploys (everything whose `prediction.modelVersion` doesn't match Flask's `GET /model/info`).
- Only the **current** prediction is kept. Findings reads its metrics from `report.json`.

---

## 4. Model

### The trash rule
| Catalog | Label |
|---|---|
| Debris (`DEB`) | Trash |
| Rocket body (`R/B`) | Trash |
| Payload, status `-` (nonoperational) | Trash |
| Payload, status `+` `P` `B` `S` `X` (operational, partial, backup, spare, extended) | Not trash |
| Unknown type (`UNK`), or payload with blank status | **Unknown.** Not trained on; the model makes predictions for these. |

Training uses in-orbit objects only: not decayed, orbit center Earth, with all 4 orbital values.

### What's in the data (profiled Nov 3 with `ml/scripts/profile_catalog.py`)
- **71,231** objects in total; **35,141 in Earth orbit**.
- In orbit: 20,253 payloads, 12,534 debris, 2,301 rocket bodies, 53 unknown type.
- Labels in orbit: **17,354 not trash, 16,295 trash, 1,492 unknown**. Nearly balanced, so the "always guess one answer" baseline is 0.50 balanced accuracy.
- Payload status: 16,905 operational, 1,460 nonoperational, 411 partial, **1,439 blank** (almost all launched before 2000, so probably dead but unlabeled).
- **332** in-orbit objects have no orbital values (data status `NEA`).
- **Starlink is 11,182 of the 17,354 not-trash objects (64%).**
- Largest launch group: Fengyun-1C (`1999-025`) with **2,316** debris pieces; Cosmos 2251 (`1993-036`) has 611. The train/test split must be grouped by launch.
- In-orbit rows are 3.3 MB as CSV, so loading the grid in the browser is fine.

### Fixes needed in `space_debris_categorizer.py`
1. **Labels:** it maps rocket bodies to not trash. Read the rule from `shared/trash-definition.json` instead.
2. **The train/test split leaks:** `GroupShuffleSplit` only runs when NORAD IDs repeat, which they never do, so it falls back to a random split and debris from the same breakup lands in both train and test. **Group by launch** (`launchGroup`). Expect a lower score, and report both numbers.
3. **Never use names or IDs as features.** Debris names contain "DEB".
4. **Write `report.json`** next to the model instead of only printing to the console.
5. Replace the placeholder in `ml/app/services/predict.py` with the real model. (`pandas`, `scikit-learn` and `joblib` are already in `ml/requirements.txt`.)

### `report.json` (drives the Findings page; no hard-coded numbers in the UI)
```json
{
  "modelVersion": "v1",
  "trainedAt": "...",
  "snapshot": { "source": "CelesTrak SATCAT", "file": "satcat-2026-11-03.csv", "rows": 0 },
  "definition": "debris + rocket bodies + nonoperational payloads",
  "features": ["PERIGEE", "APOGEE", "INCLINATION", "PERIOD"],
  "split": "80/20 grouped by launch",
  "metrics": {
    "balancedAccuracy": 0, "baselineBalancedAccuracy": 0,
    "randomSplitBalancedAccuracy": 0,
    "trashRecall": 0, "notTrashRecall": 0, "trashPrecision": 0,
    "confusionMatrix": [[0, 0], [0, 0]],
    "recallByKind": { "debris": 0, "rocketBody": 0, "deadPayload": 0 }
  },
  "featureImportances": { "INCLINATION": 0, "PERIGEE": 0, "APOGEE": 0, "PERIOD": 0 },
  "unknowns": { "count": 0, "predictedTrash": 0 },
  "mostConfidentTrash": [{ "noradId": 0, "name": "", "confidence": 0 }]
}
```

### Training approach options
- **Option 1, simplest:** train locally with the script, ship `model.joblib` + `report.json` with the Flask service.
- **Option 2:** same, but the script uploads both to Mongo with a version number, so Findings can show version history.
- **Option 3:** train from the app as a background job with live progress and an admin **Promote** step. Most impressive, most risk.
- Heroku (suggested by the `Procfile`) has a **30-second request timeout** and **deletes files written at runtime**, so never train inside a web request or save models to disk at runtime.

### Questions the class will ask
- *Why predict a label the catalog already has?* For the **unknowns** (unknown type or status), **new objects** not identified yet, and **spotting dead satellites** from orbit alone.
- *Is the score real?* Show the random split vs. the launch-grouped split, plus the baseline.
- *Limitations:* it's a categorizer, not a detection system. Catalog status can lag reality. Confidence isn't calibrated. Unknowns can't be scored.

### For the team training session
- [ ] **Starlink dominance:** train on everything and also report metrics **excluding Starlink** (recommended), or cap / downweight it?
- [ ] **Blank-status payloads:** keep as unknowns (how the app stores them), or label them trash for training?
- [ ] **Training approach:** option 1, 2 or 3? Does the professor want to see it train live?
- [ ] **"What pushed the verdict":** real per-prediction explanations (SHAP or tree contributions), or drop that panel?

---

## 5. Backend API

### Express (all under `/api/v1`)

| Method | Route | Notes |
|---|---|---|
| GET | `/objects` | In-orbit objects (`?all=true` adds decayed), only the grid's columns, gzip-compressed and cached by snapshot ID |
| GET | `/objects/:noradId` | One object (globe card, Categorize prefill) |
| GET | `/objects/orbits` | Objects with GP data, for the globe. **Exact shape in the contract below.** |
| GET | `/objects/scatter` | Compact altitude / inclination / label for all in-orbit objects (chart) |
| GET | `/summary` | Overview tiles: counts calculated in Mongo, trash share by orbit type, latest snapshot date |
| GET | `/report` | Active model's `report.json` (Findings) |
| POST | `/ml/predict` | Existing route. Change the body from `features[]` to `{ perigee, apogee, inclination, period }` |
| GET | `/ml/health` | Existing route. Powers "Model: online" |
| POST | `/admin/catalog/pull` | Admin only. Starts a pull, returns 202 + snapshot ID |
| GET | `/admin/catalog/pulls/:id` | Admin only. Pull progress and counts |

### Contract: `GET /api/v1/objects/orbits` (used by the Globe)
The frontend is built against this shape (`frontend/src/app/models/orbit.model.ts`). The route returns `[]` until the first pull, and the Globe shows "No positions yet" until then.

Returns an array with one entry per object that has GP data:
```json
[
  {
    "noradId": 27386,
    "name": "ENVISAT",
    "group": "active",
    "label": "trash",
    "prediction": null,
    "elements": {
      "OBJECT_NAME": "ENVISAT",
      "OBJECT_ID": "2002-009A",
      "EPOCH": "2026-11-02T06:12:34.567",
      "MEAN_MOTION": 14.38,
      "ECCENTRICITY": 0.0001,
      "INCLINATION": 98.2,
      "RA_OF_ASC_NODE": 120.5,
      "ARG_OF_PERICENTER": 90.1,
      "MEAN_ANOMALY": 270.0,
      "NORAD_CAT_ID": 27386,
      "ELEMENT_SET_NO": 999,
      "BSTAR": 0.0001,
      "MEAN_MOTION_DOT": 0.0,
      "MEAN_MOTION_DDOT": 0
    }
  }
]
```
- **`group`**: one of `active`, `fengyun-1c`, `cosmos-2251`, `iridium-33`, meaning which CelesTrak GP group the object came from. These are our own names; map CelesTrak's group names to them.
- **`label`**: `trash`, `not_trash` or `null` (unknown), from the trash rule in §4.
- **`prediction`**: `null` until there's a model, then `{ "isTrash": true, "confidence": 0.96 }`.
- **`elements`**: the object's CelesTrak GP record in **JSON (OMM) format, stored and returned unchanged**. The globe passes it straight to `satellite.js` (`json2satrec`). The fields above are the ones it requires; CelesTrak's JSON includes them all, and extra fields are fine. The values in the example are illustrative.
- Only include objects that have elements. The response can be large (thousands of objects), so keep gzip on.

### Flask additions (called only by Express)
`POST /predict/batch` and `GET /model/info` (version).

---

## 6. Frontend

### Libraries to add
- **AG Grid Community**, client-side row model with pagination. Revisit server-side paging only if the real payload is much bigger than a few MB compressed.
- **Cesium**, lazy-loaded on the Globe route only (~3 MB+). Copy `Workers/`, `Assets/`, `ThirdParty/`, `Widgets/` via `angular.json` assets, set `CESIUM_BASE_URL`, include `widgets.css`, and turn off the default widgets (timeline, animation, base layer picker, geocoder, help).
- **satellite.js**: computes current positions from GP data, in a **web worker**
- A small charting option for the scatter (or plain SVG/canvas)

### Visual tokens (from the mockup)
| Token | Value | Use |
|---|---|---|
| background | `#04060c` | page |
| text | `#e8f1ff` | primary text |
| text-muted | `#a9bad3` | secondary text |
| text-dim | `#8ea3c2` | captions, labels |
| cyan | `#4cc9f0` (light `#7fdcff`, `#9fe6ff`) | primary accent, active nav, buttons |
| violet | `#7b5cff` (light `#c9b8ff`) | secondary accent, nebula, unknowns |
| trash | `#ff4d6d` (text `#ff8fa3`) | TRASH |
| not-trash | `#34e0a1` (text `#7ff0c4`) | NOT TRASH, online |
| warning | `#f5b94a` | model disagrees, false alarms, new objects |
| glass panel | `linear-gradient(160deg, rgba(22,32,58,.7), rgba(8,12,24,.7))`, border `rgba(127,220,255,.16)`, `backdrop-filter: blur(16px)`, radius 16–20px | panels |
| fonts | **Space Grotesk** (UI), **JetBrains Mono** (numbers, IDs) | |
| background effect | 2-layer drifting CSS starfield + faint violet/blue nebula | all pages |

Glow is reserved for: active nav, primary buttons, status dots, and the verdict.

### Wireframes

**Shared shell** (every page except Login)
```
┌──────────────┬────────────────────────────────────────────────────┐
│ ◎ IS IT TRASH│  SECTION LABEL                    snapshot · UTC   │
│              │                                                    │
│ ▣ Overview   │  (page content)                                    │
│ ◍ Globe      │                                                    │
│ ▦ Data  29.4k│                                                    │
│ ▥ Findings v1│                                                    │
│              │                                                    │
│┌────────────┐│                                                    │
││Model v1  ● ││                                                    │
││RF · 4 feat.││                                                    │
││Trained ... ││                                                    │
│└────────────┘│                                                    │
│ (L) Lindsey  │                                                    │
│     Admin  ⇥ │                                                    │
└──────────────┴────────────────────────────────────────────────────┘
```
Active item: cyan gradient background + 2px cyan left bar. The Data badge shows the in-orbit count; the Findings badge shows the model version.

**Login**
```
┌───────────────────────────────────────────────────────────────────┐
│ ◎ IS IT TRASH                                       UTC 14:32:07  │
│                                                                   │
│   ORBITAL DEBRIS CATEGORIZATION       ┌─────────────────────────┐ │
│   Is it                (orbit rings   │ Sign in                 │ │
│   trash?                animating)    │ Use the account your    │ │
│   Is that object in orbit a working   │ team admin created.     │ │
│   satellite or space junk? A model    │ Email    [✉ ________ ]  │ │
│   trained on the public satellite     │ Password [🔒 _______ ]  │ │
│   catalog makes the call from its     │ [      Sign in  →     ] │ │
│   orbit alone.                        │                         │ │
│                                       │ ● Model service online  │ │
│   [SOURCE CelesTrak] [IN ORBIT n]     └─────────────────────────┘ │
│   [MODEL v1 · trained date]                                       │
│───────────────────────────────────────────────────────────────────│
│ Catalog data courtesy of CelesTrak · Educational categorizer      │
└───────────────────────────────────────────────────────────────────┘
```

**Overview**
```
│ CATALOG OVERVIEW                          Snapshot … · UTC         │
│ Welcome back, Lindsey.                                             │
│ N objects added since model v1. N unknowns waiting on a verdict.   │
│ ┌──────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐    │
│ │In orbit  │ │Trash   71.8% │ │Balanced acc. │ │Unknown type  │    │
│ │ 29,412   │ │▰▰▰▰▰▰▰▱▱ bar │ │0.87 vs 0.50ⓘ │ │214  Review → │    │
│ └──────────┘ └──────────────┘ └──────────────┘ └──────────────┘    │
│ ┌ Trash share by orbit ──┐ ┌ Recent categorizations ─────────────┐ │
│ │ LEO ▰▰▰▰▰▰▰▱ 76%        │ │ Object  NORAD  Orbit  Verdict  Cat. │ │
│ │ MEO ▰▰▰▰▰▱▱▱ 58%        │ │ ENVISAT 27386  LEO   TRASH   ✓      │ │
│ │ GEO ▰▰▰▰▱▱▱▱ 49%        │ │ NOAA 19 33591  LEO   TRASH   ✗      │ │
│ │ HEO ▰▰▰▰▰▰▰▰ 81%        │ │ …                                   │ │
│ └────────────────────────┘ └─────────────────────────────────────┘ │
```

**Globe**
```
│ ┌ View ──────────────────┐                ┌ ENVISAT ───── TRASH ┐  │
│ │[Globe][Alt × incl.]    │                │ NORAD 27386·2002-009A│  │
│ │Layers                  │   (Cesium      │ ESA EO satellite,    │  │
│ │☑ ● Trash       2,682   │    globe or    │ contact lost 2012.   │  │
│ │☑ ● Not trash  16,804   │    scatter     │ Type  Payload·dead   │  │
│ │☑ ● Unknown         5   │    chart)      │ Conf. 96%            │  │
│ │☑ Starlink     11,161   │                │ 764×766 km · 98.2°   │  │
│ │☐ Kessler mode          │                │ ✓ Matches catalog    │  │
│ │Red clusters: Fengyun-1C│                │[Categorize this][Data]│  │
│ │& 2009 collision debris │                │                      │  │
│ └────────────────────────┘                └──────────────────────┘  │
│ Showing N objects with public CelesTrak elements · as of …          │
```
- **Layers are by verdict** (the same split as the colors), not by CelesTrak GP group: the groups were a download detail, "active" was almost all not trash, and Cosmos 2251 / Iridium 33 are one event. The group still shows on the object card as its source.
- **Starlink toggle:** Starlink is over half the points; hiding it makes the rest readable.
- **Kessler mode:** dims everything that isn't trash.
- **Coverage gap:** CelesTrak's GP groups cover the active satellites and 3 debris events, so ~13,600 in-orbit trash objects (most debris, all rocket bodies, dead satellites) have no position. The globe shows ~14% trash against 46% in the catalog. CelesTrak has no bulk file for the rest: its Special Data Request form allows 100 objects per request and 10 requests a day, and it points bulk users to Space-Track.
- **Unknowns are approximated** (decided Nov 15): almost none have a public position (5 of 1,492), so `/objects/orbits` adds the 1,447 with all four orbital values as `group: 'approximate'`. Each is placed on an orbit built from its catalog perigee, apogee, inclination and period; the three angles the catalog doesn't have (orbit orientation and position along it) are made up from the NORAD ID, so a dot doesn't move between loads. Computed per request, never stored. A note under the globe says so.
- **Alt × inclination chart:** every in-orbit object, perigee altitude (log scale) vs. inclination, with labeled clusters (sun-synchronous debris band, GEO belt, navigation MEO).

**Categorize dialog** (opened from the Globe's object card; prefilled with the selected object)
```
│ CATEGORIZATION CONSOLE                                    UTC      │
│ Is it trash?                                                       │
│ Pick a cataloged object to check the model, or type in any orbit.  │
│ ┌ Form ───────────────────────┐ ┌ Verdict ─────────── Complete ──┐ │
│ │Catalog object [🔍 ENVISAT  ]│ │ (ring 96%)  TRASH              │ │
│ │Try (ENVISAT)(ISS)(VANGUARD) │ │             Most likely debris,│ │
│ │Perigeeⓘ [764 km] Apogee [..]│ │             rocket body or dead│ │
│ │Inclin.ⓘ [98.2°]  Period [..]│ │             satellite.         │ │
│ │Orbit LEO·sun-sync  e 0.001  │ │             ✓ Catalog agrees   │ │
│ │Altitude band 764–766 km     │ │ What pushed the verdict  (orbit│ │
│ │[      ◎ Categorize        ] │ │ Inclination ──▰▰  +0.34   to   │ │
│ └─────────────────────────────┘ │ Perigee     ──▰   +0.22   scale│ │
│                                 │ ← not trash      trash →   )   │ │
│                                 └────────────────────────────────┘ │
```
- States: idle → categorizing (radar sweep) → result. The panel border glows in the verdict color.
- "What pushed the verdict" needs real per-prediction explanations; the bars in the mockup are illustrative only.

**Data**
```
│ SATELLITE CATALOG                ┌ Snapshot CelesTrak · date      ┐ │
│ Every object in orbit, with its  │ Since v1: N new  [↻ Pull latest]│ │
│ verdict                          └─────────────────────────────────┘ │
│ [🔍 Name, NORAD or launch] (All n)(Trash n)(Not trash n)            │
│                            (Model disagrees n)(Unknown n) [⤓ CSV]   │
│ ┌──────────────────────────────────────────────────────────────────┐ │
│ │NORAD↑ Name Launch Type Status Per Apo Incl Period Catalog Pred %  │ │
│ │5   VANGUARD 1 1958-002B PAY Dead … Trash  TRASH  88%  ◍ ◎        │ │
│ │…   (⚠ when model disagrees with catalog)                         │ │
│ ├──────────────────────────────────────────────────────────────────┤ │
│ │Rows per page 50 ▾       1–50 of 29,412       ‹ 1 2 3 … 589 ›     │ │
│ └──────────────────────────────────────────────────────────────────┘ │
```
- Rows load once from `/objects`; AG Grid sorts, filters and paginates in the browser.
- Row actions: show on globe (if it has an orbit), categorize it (opens the Globe's Categorize dialog).
- "Pull latest catalog" is admin only.

**Findings**
```
│ FINDINGS · MODEL V1                 Trained … · snapshot … · N objs│
│ Orbit alone spots debris well. It struggles to tell a dead         │
│ satellite from a live one.                                         │
│ [Balanced acc 0.87 vs 0.50] [Trash recall] [Not-trash recall]      │
│ [Random-split score — inflated by leakage]                         │
│ ┌ Confusion matrix ───────────┐ ┌ What the model leans on ───────┐ │
│ │ 2×2 with counts + 1-line    │ │ feature importance bars        │ │
│ │ explanation of false alarms │ │ + "not causal" note            │ │
│ └─────────────────────────────┘ └────────────────────────────────┘ │
│ ┌ Recall by kind of trash ────┐ ┌ Most confidently trash ────────┐ │
│ │ Debris / Rocket bodies /    │ │ 1 FENGYUN 1C DEB …  99.6%      │ │
│ │ Dead satellites             │ │ …                              │ │
│ └─────────────────────────────┘ └────────────────────────────────┘ │
│ ┌ The unknowns: N objects, split bar predicted trash / not ───────┐ │
│ ┌ Method ─────────────────────┐ ┌ Limitations ───────────────────┐ │
│ Generated from report.json                                         │
```
Every number on this page comes from `report.json`.

### Cross-page links (a demo highlight)
- Data row → Globe or the Categorize dialog
- Globe object card → Categorize dialog / Data
- Categorize with a catalog object → shows **catalog label vs. prediction**. A great live moment, especially when the model is wrong and you explain why.
- Overview tiles → filtered Data views

---

## 7. Polish and demo-proofing

- **Model warm-up:** ping the ML service on login, so a sleeping host is awake before the first prediction.
- **Visible status:** "Model: online/offline" in the sidebar, and friendly errors instead of broken screens.
- **States everywhere:** loading, empty, error.
- **Performance:** lazy-load Cesium, compress and cache the grid's rows, compute positions in a web worker.
- **Accessibility:** real buttons and links, labels on inputs, visible focus states, tooltips for terms (perigee, inclination, eccentricity, balanced accuracy).
- **Honesty on screen:** data source and snapshot date, model version, "elements as of…", "showing N objects with public elements", limitations section.
- **README:** architecture diagram (Angular → Express → Flask → Mongo, CelesTrak pull), how to run, how to retrain.
- **Tests:** API tests (`/objects`, `/summary`), the trash rule, the grouped split. CI already exists.
- **Demo prep:** pull and train **before** the demo. Show the pull button working without depending on it live.

---

## 8. Quirky touches

| | Idea | Status |
|---|---|---|
| A | The verdict carries the joke; everything else is serious | Planned |
| B | Witty copy only in edge cases (404 "Lost in orbit", empty "Nothing up there", offline "Ground control isn't answering") | Open |
| C | "Most confidently trash" list in Findings | Planned |
| D | "Kessler mode" globe toggle (show only trash) | Planned |
| E | Small easter egg (loading messages, e.g. "taking out the trash") | Open |

---

## 9. Build order

### Phase 0: Styled skeleton (done)
Built lean: shared CSS classes instead of small components, one file per page, and empty placeholders instead of sample data. Login, auth and `/predict` still work.

- [x] **Theme:** `src/styles/_tokens.scss` (colors, fonts), `_base.scss` (starfield, basics), `_components.scss` (shared classes); dark Material theme
- [x] **Shell:** sidebar in `app.html` with nav, model status (checked on login), user and log out
- [x] **Routes:** Overview, Globe, Data, Findings, Admin. Home became Overview. Login restyled. Predict became a Categorize dialog on the Globe (Nov 22).
- [x] **Pages:** wireframe layouts with placeholders. Globe and Data have dashed areas for Cesium and AG Grid. The Categorize dialog shows the raw model output (no verdict until there's a trained model).
- [x] **States:** `.placeholder` (empty) and `.placeholder.error`
- Left for later: stat-tile values, nav badges, the verdict style, the page header with snapshot date and UTC clock

### Phase 1: App first, then training as a team

**1. Profile the data** (done)
- [x] Downloaded CelesTrak SATCAT once; frozen as `ml/data/satcat-2026-11-03.csv`
- [x] Counted by orbit, type, status and unknowns (§4)

**2a. Seed the catalog and serve it** (design in §3, "Getting data in")
- [x] Add backend packages: `csv-parse`, `compression`, `@types/compression`
- [x] `shared/trash-definition.json`
- [x] Schemas: `space-object.model.ts` (`objects`) and `snapshot.model.ts`
- [x] `catalog.service.ts`: `parseSatcat` and `upsertObjects` (plus `importSatcat` and `recordSnapshot`, which the pull will reuse)
- [x] Seed: load the frozen snapshot, with the `--force` safety. The admin step is skipped when `SEED_ADMIN_*` aren't set, so loading the catalog doesn't reset the admin password.
- [x] Routes: `GET /objects`, `GET /objects/:noradId`, `GET /summary`, and `GET /objects/orbits` (returns `[]` until a pull)
- [x] Jest tests for `parseSatcat`, one row per label case (debris, rocket body, dead / working / blank-status payload, UNK, decayed, no orbit values), plus the §4 counts from the frozen file
- [x] Run the seed once on the shared database (Nov 15: 71,231 objects, plus positions for 19,491 from the frozen GP elements)

**2b. Live pull and globe positions** (design in §3, "Pull")
- [x] Install `satellite.js` and check the format: it reads JSON (OMM), so store that
- [x] Frozen GP elements for the globe until the pull exists: `ml/data/gp-2026-11-15/`, loaded by the seed. `parseGp` and `applyOrbits` in `catalog.service.ts` are written for the pull to reuse.
- [ ] `pullCatalog()`: SATCAT + 4 GP groups, in the background, with the 2-hour guard
- [ ] Admin routes: `POST /admin/catalog/pull`, `GET /admin/catalog/pulls/:id`
- [ ] Handle a pull that dies mid-run: its snapshot stays `running` forever, which the 2-hour guard has to ignore or clean up
- [ ] Track which objects actually changed, so scoring can find "new or changed" ones. `updatedAt` changes on every load, so it can't tell.
- [ ] Make `/summary`'s snapshot date use the same rule as the list cache. The cache refreshes after a failed load too, so after a failed pull Overview can show an older date than the Data grid's data.
- [ ] Run one pull so the globe has positions

**3. Data page**
- [x] AG Grid (lazy-loaded route), every in-orbit object from `/objects`, sort and 50-row pages, themed from the tokens
- [x] Search by name, NORAD ID or launch; filter chips with counts (All, Trash, Not trash, Model disagrees, Unknown). The chip is in the URL (`/data?filter=unknown`) so other pages can link to a view.
- [x] Model and confidence columns hidden until objects have predictions; "Model disagrees" disabled until then
- [ ] Row actions: show on globe, categorize
- [ ] CSV export, admin "Pull latest catalog" button (needs step 2b)

**4. Overview page**
- [x] Tiles from `/summary`: in orbit, trash share, unknown; each links to its Data filter. Balanced accuracy waits for the model.
- [ ] Trash share by orbit bars (the data is already in `/summary`)
- [ ] "N new since model v1" line, Recent categorizations (need the model)

**5. Globe page**
- [x] Cesium (lazy-loaded), stylized: dark globe, cyan coastline outlines, a very faint lat/long grid, edge glow, transparent background. Coastlines are Natural Earth 1:110m (public domain, 140 KB) in `frontend/public/data/coastlines.json`. No account, token or credits needed (the Cesium logo is hidden).
- [x] Data wiring: `CatalogService.orbits()`, the `OrbitObject` type, positions computed in a web worker every 5 seconds
- [x] Points colored by prediction, else catalog label; layer toggles, Kessler mode, click to select
- [x] Layers by verdict (trash / not trash / unknown) plus a Starlink toggle, instead of by GP group (Nov 15)
- [x] Unknowns placed approximately from their orbit shape, with a note under the globe (Nov 15)
- [ ] Coverage note for the missing trash on the page (see the wireframe notes above)
- [x] Empty and error states ("No positions yet" until the first pull)
- [x] Motion: a 2.5 s fly-in on open, then one slow turn every two minutes that pauses during drag / zoom and resumes after 4 s idle (both off with "reduce motion")
- [x] `/objects/orbits` route (step 2a)
- [x] Real objects: the seed loaded positions for 19,491 objects (Nov 15)
- [ ] Once there's data: smoother satellite motion (update every second instead of every 5) and the selected object's orbit drawn as a faint ring
- [ ] Altitude × inclination chart (needs `/objects/scatter`)

**6. Categorize dialog (Nov 22)**
- [x] Merged into the Globe: the object card's button opens a dialog with **Catalog object** (search by name or NORAD ID) or **Enter an orbit**
- [x] With an object selected on the globe, the dialog opens with its orbit filled in
- [x] Picking a catalog object fills the inputs and shows its catalog label; editing a value by hand drops the catalog link
- [x] Objects with no orbital values can't be submitted

**7. Model (team session)**
- [ ] Decide the items in §4, "For the team training session"
- [ ] Apply the script fixes in §4; compare random vs. grouped split, baseline, per-kind recall
- [ ] Write `report.json`; load the model in Flask; named-field `/predict`
- [ ] Flask `/predict/batch` + `/model/info`; score all in-orbit objects

**8. Wire predictions in:** verdicts in the Categorize dialog (plus the `categorizations` collection), prediction columns on Data, Findings from `report.json`, globe colors by prediction

**9. Polish:** §7

---

## 10. Open questions

- [ ] Training items: §4, "For the team training session"
- [ ] Quirky touches B and E: yes or no?
- [ ] Deploy target: confirm Heroku (`backend/.env.example` already points at MongoDB Atlas)
- [ ] "Recent categorizations": per user or for the whole team?
- [ ] Should a live pull reject the whole SATCAT file over one bad row? Right for the seed, but for a pull it means one malformed row from CelesTrak blocks every update.
- [ ] Should `resources/` (course report, course overview PDF, deliverable drafts) be in the repo? It's tracked and not in `.gitignore`.

---

## 11. Design notes (what to avoid)

Lessons from the mockup rounds:
- **More detail, not less.** Stripping text and panels made it feel empty. Richness should come from real content: real object names, real numbers, tooltips, states, cross-links.
- **Avoid generic copy.** Use domain wording ("sun-synchronous", "Fengyun-1C debris", "contact lost 2012") instead of filler ("Mission Control", "Awaiting input").
- **No filler panels.** Every panel shows real data or does something.
- **Honest labeling.** Mark approximations, sample data and data limits on the page itself.

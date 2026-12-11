# Is It Trash: Project Plan

A web app that categorizes objects in Earth orbit as **TRASH** or **NOT TRASH** from their orbit alone, demoed in front of a class.

## Status

| | |
|---|---|
| **Done** | Phase 0 styled skeleton · data profiled and documented (`ml/data/README.md`) · step 2a: seed, `/objects*`, `/summary`, backend tests, shared database seeded with positions · Data page (grid, search, filter chips) · Overview tiles · Categorize page: globe, layers, Categorize dialog (step 6) · step 7: model v1 trained (0.959 balanced accuracy split by launch) and served by Flask, scoring job, real verdicts in the Categorize dialog · training design: Admin page with a v1 fallback (§4) |
| **Next** | Backend (Forrest): step 2b, the live pull. Model: run the scoring on the shared database (step 7), then the rest of step 8 (Findings, Overview's accuracy tile, `categorizations`). |
| **Waiting on** | Nothing for the frontend |
| **Later, as a team** | Confirm v1's default settings (§4, "For the team training session"); training from the Admin page (step 9) |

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
| Categorize | Cesium globe of objects with public positions, plus an altitude × inclination chart toggle. The object card opens the **Categorize** dialog: pick a catalog object (or the selected one) or enter an orbit, and get a verdict. |
| Data | AG Grid table of every in-orbit object with its label and prediction |
| Findings | The report: metrics, baseline, errors, limitations |
| Admin | Admins only. How the model is trained, training new versions, comparing runs and promoting one (§4, "Training design"); later the catalog pull button |

---

## 2. Decisions so far

### Product and design
| Topic | Decision |
|---|---|
| Look | First mockup's style (dark, starfield, glass, cyan/violet glow), **with more detail, not less** |
| Layout | Keep the **sidebar** and panels |
| Mockup improvements | All five: real content, richer verdict, fuller sidebar, finer detail, domain-specific wording |
| Globe | **Real positions** from CelesTrak GP groups (active satellites + 3 debris events). Unknowns, which have none, are **approximated** from their orbit shape and labeled as such (§6, Globe notes). |
| Chart | **Altitude × inclination** scatter of all in-orbit objects, as a **toggle on the Categorize page** |
| Grid | AG Grid, **loaded once in the browser** with pagination (no server-side paging) |

### Data and model
| Topic | Decision |
|---|---|
| Data source | **CelesTrak only** (see §3, "Why CelesTrak") |
| What counts as trash | **Debris, spent rocket bodies and dead satellites** (full rule in §4) |
| Training set | **In-orbit objects only** (not decayed, orbiting Earth) |
| Features | **4 orbital values only:** perigee, apogee, inclination, period. **No RCS.** |
| Blank-status payloads | **Unknown** (1,439, mostly launched before 2000). The model makes predictions for them. |
| Partially operational payloads | **Not trash** |
| Objects with no orbital values | Kept in the table, flagged "no orbit data"; never trained on or scored |
| Training data | **One frozen snapshot in the repo,** `ml/data/satcat-2026-11-03.csv`, so the whole team trains on the same file. Every training run uses it, including runs from the Admin page. |
| Training | **From the Admin page** (background run, compare, Promote), with a **committed v1** as the fallback. Flask trains, Express stores in Mongo (§4, "Training design"). |
| Deploy target | **Heroku** |
| Raw pull storage | **None.** Pulls only update the `objects` collection. |

### Process
| Topic | Decision |
|---|---|
| Build order | **App first, training as a team later.** Pages show catalog labels until a model exists. |
| Database | **One shared Atlas database** for the whole team |
| Pull trigger | Admin button only (scheduled job later if needed) |

---

## 3. Data

### Why CelesTrak
CelesTrak publishes the catalog and orbital elements openly, with no account, so the data and the predictions built from it can be shown to a professor and classmates. Nothing needs a personal login, so nothing sensitive sits in a shared `.env`.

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

**`trainingRuns`**: one per training run (§4, "Training design"): version (`v1`, `v2`, ...), status (running / done / failed), stage, settings, who started it, start and finish times, its `report.json`, whether it's live, and the error if any. v1 is recorded from Flask's committed report.

**`modelFiles`**: one compressed model file per run (~5.5 MB, under Mongo's 16 MB document limit, so no GridFS), kept apart from `trainingRuns` so listing runs never loads the files. Retention rule in §4.

**`categorizations`**: runs from the Categorize dialog (inputs, NORAD ID if picked, result, model version, user, time). Feeds "Recent categorizations" on Overview. Added with the verdicts (§9 step 8).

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

### Fixes to the training script (1–6 done Nov 26; the pipeline is now `ml/training/`, merged from Forrest's branch Nov 29)
1. **Labels:** it mapped rocket bodies (and dead payloads) to not trash. It now reads the rule from `shared/trash-definition.json`, the same rule as `labelFor` in the backend. Unknowns are left out of training and predicted afterwards.
2. **Rows:** it trained on every catalog row, including ~34k decayed objects. It now uses only in-orbit objects (no decay date, orbit center `EA`) with all four orbital values, the same rows the app scores. The imputer is gone, since nothing is missing.
3. **The train/test split leaked:** `GroupShuffleSplit` only ran when NORAD IDs repeat, which they never do, so it fell back to a random split. It now splits **by launch** (`OBJECT_ID` without the piece letter) and also reports the random split for comparison.
4. **Never use names or IDs as features.** Debris names contain "DEB". (Only the four orbital values are used.)
5. **Writes `report.json`** next to the model (default `ml/models/model.joblib`), in the shape below plus a `counts` block. `mostConfidentTrash` lists the unknowns the model is surest are trash.
6. Load the real model in `ml/app/services/predict.py` instead of the placeholder (Nov 29).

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

### Training design (decided Nov 26)

Training happens **from the Admin page**, with a committed **v1 model as the fallback**. This is option 3 from the original options (train locally and ship the file; upload versions to Mongo; train in the app), with option 1 kept as the safety net.

**Fixed choices**
- **Training data is always the frozen Nov 3 snapshot** (`ml/data/satcat-2026-11-03.csv`). Runs differ only in their settings, so their scores can be compared directly. Live pulls refresh what the app *shows* and what gets *scored*, never what the model trains on.
- **Flask trains and Express stores.** Flask still never gets database credentials. It hands the finished model file and its report to Express, and Express writes them to Mongo. The dataset never moves: the CSV ships with the ML service.
- **Deployment is Heroku.** Its two limits shape everything below: requests die after **30 seconds**, and files written at runtime are **deleted** on every restart (at least daily).
- **One definition of the data.** Official training is `ml/training/train.py` (Forrest's, merged Nov 29): it compares models, tunes the forest with nested grouped cross-validation, and publishes a verified release. That's too slow for the Train button, so Admin-page runs will be a quick fit built on the same `ml/training/dataset.py` and the tuned settings, with no search (step 9). `shared/trash-definition.json` has to ship with the ML service too: it deploys with `ml/` as its root, so it doesn't have `shared/` yet. Serving predictions doesn't read the rule; only training does.

**The v1 fallback**
- `ml/models/` holds the v1 release from `make train`, **committed**: the tuned forest (`model.joblib`, about 4.5 MB), the comparison models, `report.json` and `manifest.json`.
- Flask loads v1 at startup, every time. So right after a deploy or a restart, or when Mongo is unreachable, the app still has a working model.
- v1 shows up in the Admin runs list as "v1 · committed fallback". Promoting it rolls back to it.

**Settings a run can change** (the open team-session choices become settings, with these defaults)

| Setting | Options | Default (= v1) |
|---|---|---|
| Starlink | Train on it · leave it out of training | Train on it. Every report also scores the test set **without Starlink**, whatever the setting. |
| Blank-status payloads | Unknown (not trained on) · trash | Unknown, matching how the app labels them |
| Trees | 50–500 | 200 |
| Test share | 10–30% of launches | 20% |

Fixed in every run: the four orbital features, the trash rule file, the split by launch, the random-split comparison, the baseline and random seed 42.

**How a run works**
```
Admin page → POST /admin/models/train { settings }                  (Express, admins only)
  Express: refuse if a run is already going; create trainingRuns { version: v2, status: running }
  Express → Flask POST /train { runId, settings }  ← 202 right away; training starts in a background thread
  Express polls Flask GET /train/:runId every 2 s  ← { stage: loading | splitting | training | evaluating | done | failed }
  When done: Express → Flask GET /train/:runId/result  ← model file (compressed) + report.json
             Express stores the file in modelFiles and the report on the run; marks the run done
  Admin page polls GET /admin/models/runs/:id for the stage, then shows the scores
```
- **Background, not in the request:** a run takes ~11 s on a laptop and will be slower on a Heroku dyno. It must never sit inside one request.
- **One run at a time:** this keeps a dyno's memory (512 MB on the basic plan) safe. Check peak memory on Heroku before the demo.
- **Flask state lives in memory,** so gunicorn has to run with **one worker** (`--workers 1`). Otherwise a poll can land on a worker that never heard of the run.
- **A dyno restart mid-run loses it.** Express marks a run `failed` if Flask stops knowing about it, or after 5 minutes with no progress, so nothing stays `running` forever. That's the same problem the catalog pull has (§9 step 2b).
- **Finalize on read:** if Express restarts while polling, the next `GET /admin/models/runs/:id` picks the run back up, so the admin page finishes it.

**Promote (making a run live)**
```
Admin page → POST /admin/models/:version/promote
  Express: mark it live in trainingRuns; send its model file to Flask PUT /model
  Flask: load it and answer /model/info with the new version
  Express: start the scoring job (§3, "Scoring and storing predictions"): everything whose
           prediction.modelVersion doesn't match is re-scored in batches of 1,000
```
- **After a Flask restart** Flask is back on v1 while Mongo says v2 is live. Express checks `GET /model/info` on its own startup and on every `/ml/health` call (the sidebar status check after login), and sends the live model back when the versions differ. Until then predictions come from v1. That's never broken, just older.
- **Findings and Overview** read the **live** run's report through `GET /report`, so the numbers always match the model that's answering.
- **Only our own models get loaded.** A model file is a pickle, which can run code when loaded. Flask only loads files it trained itself or that came back from Express's `modelFiles`, and there's no upload button.
- **Retention:** keep v1, the live run and the 10 most recent runs. Older model files are deleted (their reports stay, so the runs list keeps its history). At ~5.5 MB each this stays well inside Atlas's free 512 MB.

**The Admin page** (replaces the placeholder)
1. **How we train:** a write-up of the live model's approach: which rows (in Earth orbit, all four orbital values, trash rule from `shared/trash-definition.json`), features, split by launch and why, and the live settings. It's built from the live run's report and settings, so it can't drift from what was actually trained. The reasoning (why launch groups, why no names or RCS) is fixed text that comes from this section.
2. **Train a new version:** the settings form with the defaults filled in, and a Train button that shows the stages while it runs.
3. **Runs:** version, when, who, settings, then the balanced accuracy split by launch next to the random split, the baseline, recall on dead payloads and the no-Starlink score. The live version gets a badge, and the others get **Promote** buttons.

**What the class sees:** an admin picks a setting (say, leave Starlink out), presses Train, watches the stages, compares the result with v1 in the runs list, and promotes it. Then the Data page's model column and the globe colors update as scoring finishes.

### Questions the class will ask
- *Why predict a label the catalog already has?* For the **unknowns** (unknown type or status), **new objects** not identified yet, and **spotting dead satellites** from orbit alone.
- *Is the score real?* Show the random split vs. the launch-grouped split, plus the baseline.
- *Limitations:* it's a categorizer, not a detection system. Catalog status can lag reality. Confidence isn't calibrated. Unknowns can't be scored.

### For the team training session
- [ ] **Starlink dominance:** now a training setting. Confirm v1's default (train on it, and always report the score without it).
- [ ] **Blank-status payloads:** now a training setting. Confirm v1's default (unknown, not trained on).
- [x] **Training approach:** train from the Admin page, with a committed v1 fallback (Nov 26, "Training design" above).
- [x] **"What pushed the verdict":** dropped (Nov 29). The Categorize dialog shows the verdict, confidence and catalog comparison only.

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
| GET | `/report` | The live model's `report.json` (Findings, Overview) |
| POST | `/ml/predict` | Body `{ perigee, apogee, inclination, period }` → `{ isTrash, confidence, modelVersion }` (named fields since Nov 29) |
| GET | `/ml/health` | Existing route. Powers "Model: online" |
| POST | `/admin/catalog/pull` | Admin only. Starts a pull, returns 202 + snapshot ID |
| GET | `/admin/catalog/pulls/:id` | Admin only. Pull progress and counts |
| POST | `/admin/models/train` | Admin only. Starts a training run with `{ settings }`, returns 202 + run ID. Refused while a run is going. |
| GET | `/admin/models/runs` | Admin only. Every run with settings and scores (no model files) |
| GET | `/admin/models/runs/:id` | Admin only. One run's stage, then its report. Finishes the run if Express lost track of it. |
| POST | `/admin/models/:version/promote` | Admin only. Makes a run live, sends it to Flask, starts re-scoring |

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
| Method | Route | Notes |
|---|---|---|
| POST | `/predict` | Named fields `{ perigee, apogee, inclination, period }` → `{ isTrash, confidence, modelVersion }` |
| POST | `/predict/batch` | `[{ noradId, perigee, apogee, inclination, period }, …]` (~1,000 per call, 2,000 max) → `{ modelVersion, predictions: [{ noradId, isTrash, confidence }, …] }`. The version comes back so Express stores the one that actually scored. |
| GET | `/model/info` | `{ modelVersion }` of the model in memory (`null` if none). `/health` includes it too. |
| GET | `/model/report` | The loaded model's `report.json`; for now `GET /report` passes it through, so Express can also record v1 from it later |
| PUT | `/model` | A model file from Express's `modelFiles` (the live one); Flask loads it |
| POST | `/train` | `{ runId, settings }` → 202; trains in a background thread |
| GET | `/train/:runId` | `{ stage, error? }` |
| GET | `/train/:runId/result` | The finished model file + `report.json`; Flask drops them from memory once Express has them |

Runs with one gunicorn worker (`--workers 1`), because training state is in memory (§4).

---

## 6. Frontend

### Libraries to add
- **AG Grid Community**, client-side row model with pagination. Revisit server-side paging only if the real payload is much bigger than a few MB compressed.
- **Cesium**, lazy-loaded on the Categorize route only (~3 MB+). Copy `Workers/`, `Assets/`, `ThirdParty/`, `Widgets/` via `angular.json` assets, set `CESIUM_BASE_URL`, include `widgets.css`, and turn off the default widgets (timeline, animation, base layer picker, geocoder, help).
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
│ ◎ Categorize │                                                    │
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

**Categorize** (the globe page; sidebar tab and `/categorize` route since Nov 22)
```
│ ┌ View ──────────────────┐                ┌ ENVISAT ───── TRASH ┐  │
│ │[Globe][Alt × incl.]    │                │ NORAD 27386·2002-009A│  │
│ │Layers                  │   (Cesium      │ ESA EO satellite,    │  │
│ │☑ ● Trash       2,682   │    globe or    │ contact lost 2012.   │  │
│ │☑ ● Not trash  16,804   │    scatter     │ Type  Payload·dead   │  │
│ │☑ ● Unknown         5   │    chart)      │ Conf. 96%            │  │
│ │☑ Starlink     11,161   │                │ 764×766 km · 98.2°   │  │
│ │                        │                │ ✓ Matches catalog    │  │
│ │                        │                │[Categorize this][Data]│  │
│ └────────────────────────┘                └──────────────────────┘  │
│ Showing N objects with public CelesTrak elements · as of …          │
```
- **Layers are by verdict** (the same split as the colors), not by CelesTrak GP group: the groups were a download detail, "active" was almost all not trash, and Cosmos 2251 / Iridium 33 are one event. The group still shows on the object card as its source.
- **Starlink layer:** Starlink is over half the points; hiding it makes the rest readable. It's its own layer (Dec 10): every Starlink is in it whatever its verdict, colored by verdict, and the other layers leave Starlink out, so the four counts add up to the total.
- **Kessler mode and the debris note were removed (Dec 10).** The Trash layer already shows trash alone. The note promised "red clusters", but the debris has spread into rings over the years, and only ~2,700 trash objects have public positions, so there were no clusters to see.
- **Coverage gap:** CelesTrak's GP groups cover the active satellites and 3 debris events, so ~13,600 in-orbit trash objects (most debris, all rocket bodies, dead satellites) have no position. The globe shows ~14% trash against 46% in the catalog. CelesTrak has no bulk file for the rest: its Special Data Request form allows 100 objects per request and 10 requests a day.
- **Unknowns are approximated** (decided Nov 15): almost none have a public position (5 of 1,492), so `/objects/orbits` adds the 1,447 with all four orbital values as `group: 'approximate'`. Each is placed on an orbit built from its catalog perigee, apogee, inclination and period; the three angles the catalog doesn't have (orbit orientation and position along it) are made up from the NORAD ID, so a dot doesn't move between loads. Computed per request, never stored. A note under the globe says so.
- **Alt × inclination chart:** every in-orbit object, perigee altitude (log scale) vs. inclination, with labeled clusters (sun-synchronous debris band, GEO belt, navigation MEO).

**Categorize dialog** (opened from the globe's object card; prefilled with the selected object)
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
- "What pushed the verdict" was dropped (Nov 29): it needed real per-prediction explanations, and the bars in the mockup were illustrative only.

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
- Row actions: show on globe (if it has an orbit), categorize it (opens the Categorize dialog on the globe).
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
- Data row → the globe or the Categorize dialog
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
| C | "Most confidently trash" list in Findings | Done (Nov 29) |
| D | "Kessler mode" globe toggle (show only trash) | Dropped (Dec 10): the Trash layer does the same |
| E | Small easter egg (loading messages, e.g. "taking out the trash") | Open |

---

## 9. Build order

### Phase 0: Styled skeleton (done)
Built lean: shared CSS classes instead of small components, one file per page, and empty placeholders instead of sample data. Login, auth and `/predict` still work.

- [x] **Theme:** `src/styles/_tokens.scss` (colors, fonts), `_base.scss` (starfield, basics), `_components.scss` (shared classes); dark Material theme
- [x] **Shell:** sidebar in `app.html` with nav, model status (checked on login), user and log out
- [x] **Routes:** Overview, Categorize, Data, Findings, Admin. Home became Overview. Login restyled. Nov 22: Predict became a dialog on the globe page, and that page was renamed Globe → Categorize (`/categorize`).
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
- [x] Row click (or Enter) opens the Categorize dialog filled in from the row (Dec 10)
- [x] Show on globe (Dec 10): a button in the Categorize dialog, next to the picked object, instead of a column in the grid. From Data it opens /categorize?norad=ID; on the globe page it flies there directly. Either way the object is selected, enlarged and ringed.
- [ ] CSV export, admin "Pull latest catalog" button (needs step 2b)

**4. Overview page**
- [x] Tiles from `/summary`: in orbit, trash share, unknown; each links to its Data filter. Balanced accuracy waits for the model.
- [x] Trash share by orbit bars (Nov 29)
- [ ] "N new since model v1" line (needs the live pull)
- [x] Recent categorizations (Nov 29)

**5. Categorize page (the globe)**
- [x] Cesium (lazy-loaded), stylized: dark globe, cyan coastline outlines, a very faint lat/long grid, edge glow, transparent background. Coastlines are Natural Earth 1:110m (public domain, 140 KB) in `frontend/public/data/coastlines.json`. No account, token or credits needed (the Cesium logo is hidden).
- [x] Data wiring: `CatalogService.orbits()`, the `OrbitObject` type, positions computed in a web worker every 5 seconds
- [x] Points colored by prediction, else catalog label; layer toggles, click to select
- [x] Layers by verdict (trash / not trash / unknown) plus Starlink as its own layer, instead of by GP group (Nov 15; Starlink became a real layer Dec 10)
- [x] Unknowns placed approximately from their orbit shape, with a note under the globe (Nov 15)
- [ ] Coverage note for the missing trash on the page (see the wireframe notes above)
- [x] Empty and error states ("No positions yet" until the first pull)
- [x] Motion: a 2.5 s fly-in on open, then one slow turn every two minutes that pauses during drag / zoom and resumes after 4 s idle (both off with "reduce motion")
- [x] `/objects/orbits` route (step 2a)
- [x] Real objects: the seed loaded positions for 19,491 objects (Nov 15)
- [ ] Once there's data: smoother satellite motion (update every second instead of every 5) and the selected object's orbit drawn as a faint ring
- [ ] Altitude × inclination chart (needs `/objects/scatter`)

**6. Categorize dialog (Nov 22)**
- [x] Merged into the globe page: the object card's button opens a dialog with **Catalog object** (search by name or NORAD ID) or **Enter an orbit**
- [x] With an object selected on the globe, the dialog opens with its orbit filled in
- [x] Picking a catalog object fills the inputs and shows its catalog label; editing a value by hand drops the catalog link
- [x] Objects with no orbital values can't be submitted

**7. Model v1 and Flask** (design in §4, "Training design")
- [x] Apply the script fixes in §4; compare random vs. grouped split, baseline, per-kind recall (Nov 26)
- [x] Write `report.json` (Nov 26)
- [x] Training pipeline: Forrest's `ml/training/` merged Nov 29 (five models compared, tuned forest, nested grouped CV, release manifest, figures). It replaced our `ml/app/training.py` and `ml/scripts/train.py`. Decided Nov 29: v1 is his tuned forest, and the headline accuracy is the grouped-CV mean (96.0%), not the single test split (97.4%).
- [ ] Confirm v1's defaults with the team (§4, "For the team training session")
- [x] v1 release committed in `ml/models/` (Forrest's run, release `v1-00812e1532a4`): the fallback
- [x] Flask: load v1 at startup; named-field `/predict`, `/predict/batch`, `/model/info`, `/model/report` (Nov 29)
- [x] Express: named-field `/ml/predict`, `GET /report`, and the scoring job (`scoring.service.ts`, `make score`, the last step of the seed) (Nov 29)
- [ ] Run the scoring on the shared database (fills the Data page's model columns and the globe colors for everyone)
- [x] Categorize dialog: real verdict, confidence, and catalog vs. model for a picked object (Nov 29; the first part of step 8)

**8. Wire predictions in**
- [x] Verdicts in the Categorize dialog (Nov 29)
- [x] Findings from `GET /report` (Nov 29): tiles (balanced accuracy vs. baseline, trash and not-trash recall, random split, without Starlink), confusion matrix, feature importance, recall by kind, most confidently trash, the unknowns, method, limitations. The headline sentence is written from the numbers.
- [x] Overview: balanced-accuracy tile from `GET /report` (links to Findings); trash share by orbit bars from `/summary` (Nov 29)
- [x] `categorizations` collection (whole team) and Overview's "Recent categorizations" (Nov 29): `/ml/predict` saves every run; `GET /categorizations` lists the newest
- [ ] Prediction columns on Data and globe colors by prediction: already built, they appear after the scoring run (step 7)

**Admin page: users (Dec 10)**
- [x] Add a user (email, password, role; making an admin asks first), list accounts, reset a password, delete a user. Server-side admin check on every route (`/admin/users`); passwords only stored as bcrypt hashes; you can't delete yourself or the last admin
- [ ] A deleted user's login token keeps working until it expires (8 h), because `authenticate` only checks the token, not that the account still exists
- [ ] No way for users to change their own password yet

**9. Training from the Admin page** (design in §4, "Training design")
- [ ] Ship `shared/trash-definition.json` with the ML service (it deploys with `ml/` as its root)
- [ ] Quick training run for the Train button: `ml/training/dataset.py` + the tuned settings, no search; report in the same schema so Findings reads it unchanged
- [ ] Mongo: `trainingRuns` and `modelFiles` (§3); record v1 from `/model/report`
- [ ] Flask: `POST /train` (background thread, stages), `GET /train/:runId`, `GET /train/:runId/result`, `PUT /model`; gunicorn `--workers 1`
- [ ] Express: `/admin/models/*` routes, the 2-second poll, failing stale runs, finalize on read, one run at a time
- [ ] Promote: send the model to Flask, re-score; re-send the live model when `/model/info` shows Flask restarted on v1
- [ ] Retention: v1, the live run and the 10 most recent model files
- [ ] Admin page: "How we train", the settings form with stages, the runs list with Promote
- [ ] On Heroku: time a run and check peak memory against the dyno's 512 MB

**10. Polish:** §7
- [x] Glossary (Dec 10): a Terms section at the bottom of Findings, grouped (Orbits, The catalog, The model, Scores). Every definition lives in `frontend/src/app/models/glossary.ts`, and the tooltips on Overview, Data, the Categorize dialog and Findings read from it, so they can't drift apart
- [x] Load times (Dec 10): lazy pages preload after login (`preload-after-login.ts`); the object and orbit lists are cached for the session (`CatalogService`, cleared on logout); pages cross-fade (view transitions, 200 ms); the globe builds its ~19k dots 2,000 per frame behind a loading card, then the whole canvas fades in with CSS and the camera flies in; selection restyles only the old and new dot. Fading each dot's color per frame froze the page, so the fade is the canvas, not the dots (Dec 10)

---

## 10. Open questions

- [ ] Training items: §4, "For the team training session"
- [ ] Quirky touches B and E: yes or no?
- [x] Deploy target: Heroku (Nov 26)
- [x] "Recent categorizations": the whole team (Nov 29)
- [ ] Should a live pull reject the whole SATCAT file over one bad row? Right for the seed, but for a pull it means one malformed row from CelesTrak blocks every update.
- [ ] Should `resources/` (course report, course overview PDF, deliverable drafts) be in the repo? It's tracked and not in `.gitignore`.

---

## 11. Design notes (what to avoid)

Lessons from the mockup rounds:
- **More detail, not less.** Stripping text and panels made it feel empty. Richness should come from real content: real object names, real numbers, tooltips, states, cross-links.
- **Avoid generic copy.** Use domain wording ("sun-synchronous", "Fengyun-1C debris", "contact lost 2012") instead of filler ("Mission Control", "Awaiting input").
- **No filler panels.** Every panel shows real data or does something.
- **Honest labeling.** Mark approximations, sample data and data limits on the page itself.

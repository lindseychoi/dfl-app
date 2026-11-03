# Is It Trash: Project Plan

A working plan for the app, collected from the design conversation and the mockups.

The wireframes in §6 describe the agreed design. All example numbers, percentages and NORAD IDs in them are **sample data**. Real values come from the data profiling and training steps below.

---

## 1. Goal

A web app that classifies objects in Earth orbit as **TRASH** or **NOT TRASH** from their orbit alone. It will be **demoed in front of a class**, so it has to:

- work reliably live
- show the data it was trained on (table)
- show the results honestly (findings / report)
- have a memorable visual moment (globe)
- read as polished, staff-engineer-level work

### Pages

| Page | Purpose |
|---|---|
| Login | Sign in (existing auth) |
| Overview | Landing page after login: catalog and model summary, recent classifications |
| Globe | Cesium globe of objects with public positions, plus an altitude × inclination chart toggle |
| Classify | Enter an orbit or pick a catalog object and get a verdict |
| Data | AG Grid, server-paginated, every in-orbit object with its prediction |
| Findings | The report: metrics, baseline, errors, limitations |

---

## 2. Decisions so far

| Topic | Decision |
|---|---|
| Data source | **CelesTrak only** (see §3 for why not Space-Track) |
| Trash definition | **C: debris + rocket bodies + nonoperational payloads** |
| Training set | **In-orbit objects only** (no decay date, Earth-orbiting) |
| Features | **4 orbital elements only:** perigee, apogee, inclination, period. **No RCS.** |
| Globe | **Real positions** from CelesTrak GP groups (active satellites + 3 debris events) |
| Chart | **Altitude × inclination** scatter, all in-orbit objects, as a **toggle on the Globe page** |
| Look | First mockup's style (dark, starfield, glass, cyan/violet glow), **with more detail, not less** |
| Layout | Keep the **sidebar** and panels |
| Mockup improvements | All five: real content, richer verdict, fuller sidebar, finer detail, domain-specific wording |

---

## 3. Data

### Why not Space-Track
Space-Track's user agreement says:

> "The User agrees not to transfer any data or technical information received from this website… including the analysis of data, to any other entity without prior express approval."

Showing their data (or model predictions built from it) to a professor or classmates counts as transferring it. Their agreement also forbids sharing login credentials, so they can't sit in a shared `.env`. Approval is possible through their **Data Requests** page, but it may not arrive before the demo. **Decision: CelesTrak only.**

### CelesTrak sources

| Source | Gives us | Used for |
|---|---|---|
| **SATCAT CSV** (full catalog, includes decayed) | NORAD ID, name, object ID (launch), `OBJECT_TYPE` (PAY / R/B / DEB / UNK), `OPS_STATUS_CODE`, perigee, apogee, inclination, period, launch and decay dates, `ORBIT_CENTER` | Data table, training, Findings |
| **GP groups** (current orbital elements / TLEs) | Position data for: active satellites, Fengyun-1C debris, Iridium 33 debris, Cosmos 2251 debris | Globe positions only |

- SATCAT has an orbit's **shape**, not its **position**. Placing a dot needs GP data (RAAN, argument of perigee, mean anomaly, epoch).
- CelesTrak has **no "all objects" GP group**. The globe can only show active satellites and the 3 debris events. Say so on the page: *"Showing N objects with public CelesTrak elements."*
- **Usage limits:** CelesTrak enforces about one download per update (data updates every 2 hours) and may block clients over ~100 MB/day. Pull on a schedule into Mongo and **never call CelesTrak from the browser or on page load.**
- Verify the exact URLs, column names and group names against CelesTrak's docs before building the pull job.

### Mongo collections

| Collection | Contents |
|---|---|
| `objects` | One document per SATCAT row, keyed by `noradId`. Catalog fields + `isTrash` (label under definition C) + `prediction { isTrash, confidence, modelVersion }` + optional `orbit { tle1, tle2, epoch }` when GP data exists. Indexed on the fields the grid sorts and filters by. |
| `catalog_snapshots` | One per pull: pulled at, source, row counts, how many have orbits, new and changed counts |
| `models` | One per trained version: report JSON, training snapshot, active flag. Model file in GridFS (only needed if we adopt training option 2). |

We store the orbit **on the object** rather than in a separate collection, so the globe query is just "objects that have an orbit". No join on read.

### Pull job (Express)
```
fetch SATCAT CSV → fetch GP groups (4 requests) →
  1. upsert SATCAT rows into `objects` by noradId (bulkWrite)
  2. set objects[noradId].orbit from GP records (bulkWrite)
  3. clear `orbit` on objects missing from this GP pull
  4. score new or changed objects with the current model
  5. write a `catalog_snapshots` record
```
Triggered by the admin **"Pull latest catalog"** button on the Data page and/or a daily schedule. Express owns this because it already owns Mongo and auth. Flask only **reads** `objects` when training.

---

## 4. Model

### Labels (definition C)
| Catalog | Label |
|---|---|
| `DEB` | Trash |
| `R/B` | Trash |
| `PAY` + nonoperational status | Trash |
| `PAY` + operational status | Not trash |
| `UNK`, or payload with unknown status | **Excluded from training.** These are the inference set (the "unknowns"). |

Check how `OPS_STATUS_CODE` is filled in the real data before finalizing. It may be blank or stale for many payloads.

### Filters
- Not decayed (`DECAY_DATE` empty)
- Earth-orbiting (`ORBIT_CENTER` = Earth)
- Valid orbit values (the script already checks these)

### Fixes needed in `space_debris_classifier.py`
1. **Labels:** the script currently maps `ROCKET BODY → 0`. Change it to definition C above.
2. **Train/test split leaks:** `GroupShuffleSplit` only runs when NORAD IDs repeat, which they never do in SATCAT, so it falls back to a random split. Fragments from the same breakup land in both train and test. **Group the split by launch** (the `yyyy-nnn` part of the object ID). Expect a lower score, and report both numbers in Findings.
3. **Never use names or IDs as features.** Debris names contain "DEB".
4. **Write `report.json`** next to the model, instead of only printing to the console (see below).
5. Add `pandas`, `scikit-learn` and `joblib` to `ml/requirements.txt`, and replace the placeholder in `ml/app/services/predict.py` with the real model.

### `report.json` (drives the Findings page, no hard-coded numbers in the UI)
```json
{
  "modelVersion": "v1",
  "trainedAt": "...",
  "snapshot": { "source": "CelesTrak SATCAT", "pulledAt": "...", "rows": 0 },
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

### Training approach (undecided)
- **Option 1, simplest (start here):** train locally with the script, deploy `model.joblib` + `report.json` with the Flask service.
- **Option 2:** same, but the script uploads both to Mongo with a version number. Findings shows version history. It survives restarts.
- **Option 3:** train from the app as a background job with live progress, and an admin **Promote** step. Most impressive, most risk.
- Your professor may want to **see it train**. Ask her. If yes, that points to option 3 (or a recorded or scripted training demo).
- Note: the `Procfile` suggests Heroku. Heroku has a **30-second request timeout** and **deletes files written at runtime** on restart, so never train inside a web request or save models to disk at runtime.

### Questions the class will ask (have answers ready)
- *Why predict a label the catalog already has?* Because of the **unknowns** (UNK type, unknown operational status), **new objects** not identified yet, and **spotting dead satellites** from orbit alone.
- *Is the score real?* Show the random split vs. the launch-grouped split, plus the baseline.
- *Limitations:* it's a classifier, not a detection system. Catalog status can lag reality. Confidence isn't calibrated. Unknowns can't be scored.

---

## 5. Backend API (Express)

| Method | Route | Notes |
|---|---|---|
| GET | `/api/objects` | Server-side pagination, sort, filter, search (powers AG Grid) |
| GET | `/api/objects/:noradId` | One object (globe card, Classify prefill) |
| GET | `/api/objects/orbits` | Objects with GP data: noradId, name, TLE, prediction (globe) |
| GET | `/api/objects/scatter` | Compact altitude / inclination / prediction for all in-orbit objects (chart) |
| GET | `/api/summary` | Overview tiles: counts, trash share by orbit type, snapshot info |
| GET | `/api/report` | Active model's `report.json` (Findings) |
| POST | `/api/ml/predict` | Existing route. Change the body from `features[]` to named fields `{ perigee, apogee, inclination, period }` |
| GET | `/api/ml/health` | Existing route. Powers "Model: online" |
| POST | `/api/admin/catalog/pull` | Admin only. Runs the pull job and returns a snapshot summary |

---

## 6. Frontend

### Stack additions
- **AG Grid Community** with the **Infinite Row Model + pagination** (server-side pagination is supported in the free edition this way)
- **Cesium**, lazy-loaded on the Globe route only (bundle is ~3 MB+). Copy `Workers/`, `Assets/`, `ThirdParty/`, `Widgets/` via `angular.json` assets, set `CESIUM_BASE_URL`, and include `widgets.css`. Turn off the default widgets (timeline, animation, base layer picker, geocoder, help).
- **satellite.js**: compute positions from TLEs in a **web worker**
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

### Shared shell (every page except Login)
```
┌──────────────┬────────────────────────────────────────────────────┐
│ ◎ IS IT TRASH│  SECTION LABEL                    snapshot · UTC   │
│              │                                                    │
│ ▣ Overview   │  (page content)                                    │
│ ◍ Globe      │                                                    │
│ ◎ Classify   │                                                    │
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

### Login
```
┌───────────────────────────────────────────────────────────────────┐
│ ◎ IS IT TRASH                                       UTC 14:32:07  │
│                                                                   │
│   ORBITAL DEBRIS CLASSIFICATION       ┌─────────────────────────┐ │
│   Is it                (orbit rings   │ Sign in                 │ │
│   trash?                animating)    │ Use the account your    │ │
│   A random forest trained on the      │ team admin created.     │ │
│   CelesTrak catalog flags debris,     │ Email    [✉ ________ ]  │ │
│   rocket bodies and dead satellites   │ Password [🔒 _______ ]  │ │
│   from four orbital elements.         │ [      Sign in  →     ] │ │
│                                       │ ● Model service online  │ │
│   [SOURCE CelesTrak] [IN ORBIT n]     └─────────────────────────┘ │
│   [MODEL v1 · trained date]                                       │
│───────────────────────────────────────────────────────────────────│
│ Catalog data courtesy of CelesTrak · Educational classifier       │
└───────────────────────────────────────────────────────────────────┘
```

### Overview
```
│ CATALOG OVERVIEW                          Snapshot … · UTC         │
│ Welcome back, Lindsey.                                             │
│ N objects added since model v1. N unknowns waiting on a verdict.   │
│ ┌──────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐    │
│ │In orbit  │ │Trash   71.8% │ │Balanced acc. │ │Unknown type  │    │
│ │ 29,412   │ │▰▰▰▰▰▰▰▱▱ bar │ │0.87 vs 0.50ⓘ │ │214  Review → │    │
│ └──────────┘ └──────────────┘ └──────────────┘ └──────────────┘    │
│ ┌ Trash share by orbit ──┐ ┌ Recent classifications ─────────────┐ │
│ │ LEO ▰▰▰▰▰▰▰▱ 76%        │ │ Object  NORAD  Orbit  Verdict  Cat. │ │
│ │ MEO ▰▰▰▰▰▱▱▱ 58%        │ │ ENVISAT 27386  LEO   TRASH   ✓      │ │
│ │ GEO ▰▰▰▰▱▱▱▱ 49%        │ │ NOAA 19 33591  LEO   TRASH   ✗      │ │
│ │ HEO ▰▰▰▰▰▰▰▰ 81%        │ │ …                                   │ │
│ └────────────────────────┘ └─────────────────────────────────────┘ │
```

### Globe
```
│ ┌ View ──────────────────┐                ┌ ENVISAT ───── TRASH ┐  │
│ │[Globe][Alt × incl.]    │                │ NORAD 27386·2002-009A│  │
│ │Layers                  │   (Cesium      │ ESA EO satellite,    │  │
│ │☑ Active sats   9,640   │    globe or    │ contact lost 2012.   │  │
│ │☑ Fengyun-1C    2,610   │    scatter     │ Type  Payload·dead   │  │
│ │☑ Cosmos 2251   1,180   │    chart)      │ Conf. 96%            │  │
│ │☑ Iridium 33      412   │                │ 764×766 km · 98.2°   │  │
│ │[Kessler mode   ○━ ]    │                │ ✓ Matches catalog    │  │
│ │● Trash  ● Not trash    │                │[Classify this][Data] │  │
│ └────────────────────────┘                └──────────────────────┘  │
│ Showing N objects with public CelesTrak elements · as of …          │
```
- **Kessler mode:** dims everything that isn't trash.
- **Alt × inclination chart:** every in-orbit object, perigee altitude (log scale) vs. inclination, with labeled clusters (sun-synchronous debris band, GEO belt, navigation MEO).

### Classify
```
│ CLASSIFICATION CONSOLE                                    UTC      │
│ Is it trash?                                                       │
│ Pick a cataloged object to check the model, or type in any orbit.  │
│ ┌ Form ───────────────────────┐ ┌ Verdict ─────────── Complete ──┐ │
│ │Catalog object [🔍 ENVISAT  ]│ │ (ring 96%)  TRASH              │ │
│ │Try (ENVISAT)(ISS)(VANGUARD) │ │             Most likely debris,│ │
│ │Perigeeⓘ [764 km] Apogee [..]│ │             rocket body or dead│ │
│ │Inclin.ⓘ [98.2°]  Period [..]│ │             satellite.         │ │
│ │Orbit LEO·sun-sync  e 0.001  │ │             ✓ Catalog agrees   │ │
│ │Altitude band 764–766 km     │ │ What pushed the verdict  (orbit│ │
│ │[      ◎ Classify          ] │ │ Inclination ──▰▰  +0.34   to   │ │
│ └─────────────────────────────┘ │ Perigee     ──▰   +0.22   scale│ │
│                                 │ ← not trash      trash →   )   │ │
│                                 └────────────────────────────────┘ │
```
- States: idle → classifying (radar sweep) → result. The panel border glows in the verdict color.
- "What pushed the verdict" needs real per-prediction contributions (e.g. SHAP or tree contributions). The bars in the mockup are illustrative only.

### Data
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
- Each page is fetched from the API. Sort and filter happen in Mongo.
- Row actions: show on globe (if it has an orbit), open in Classify.
- "Pull latest catalog" is admin only.

### Findings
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
- Data row → Globe or Classify
- Globe object card → Classify / Data
- Classify with a catalog object → shows **catalog label vs. prediction**. This is a great live moment, especially when the model is wrong and you explain why.
- Overview tiles → filtered Data views

---

## 7. Polish and demo-proofing

- **Model warm-up:** ping the ML service on login. If it's on a host that sleeps when idle, the first prediction in front of the class will hang.
- **Visible status:** "Model: online/offline" in the sidebar card, and friendly errors instead of broken screens.
- **States everywhere:** loading (skeletons), empty, error.
- **Performance:** lazy-load Cesium, server-paginate the grid, compute positions in a web worker.
- **Accessibility:** real buttons and links, labels on inputs, visible focus states, tooltips for terms (perigee, inclination, eccentricity, balanced accuracy).
- **Honesty on screen:** data source and snapshot date, model version, "elements as of…", "showing N objects with public elements", limitations section.
- **README:** architecture diagram (Angular → Express → Flask → Mongo, CelesTrak pull), how to run, how to retrain.
- **Tests:** a few API tests (pagination, filters), ML tests (label mapping, grouped split), CI already exists.
- **Demo prep:** pull and train **before** the demo. Show the pull button working without depending on it live.

---

## 8. Quirky touches

| | Idea | Status |
|---|---|---|
| A | The verdict carries the joke; everything else is serious | In mockup |
| B | Witty copy only in edge cases (404 "Lost in orbit", empty "Nothing up there", offline "Ground control isn't answering") | Open |
| C | "Most confidently trash" list in Findings | In mockup |
| D | "Kessler mode" globe toggle (show only trash) | In mockup |
| E | Small easter egg (loading messages, e.g. "taking out the trash") | Open |

---

## 9. Build order

### Phase 0: Styled skeleton
Get the whole app looking right with placeholder content, so every later phase is just wiring real data into existing UI. The existing login, auth and `/predict` flow keep working throughout.

- [ ] **Theme:** visual tokens from §6 as CSS custom properties in `styles.scss`, a dark Material theme to match, Space Grotesk + JetBrains Mono fonts, and the starfield + nebula background
- [ ] **Shell:** replace the current sidenav with the sidebar from the wireframe: brand, nav with icons and badges, model status card, user and log out
- [ ] **Routes:** Overview, Globe, Classify, Data, Findings (all behind `authGuard`). Home becomes Overview. Restyle Login.
- [ ] **Shared pieces:** glass panel style, stat tile, status dot, verdict badge (TRASH / NOT TRASH), section header (label + snapshot + UTC clock)
- [ ] **Each page:** the wireframe layout with placeholder content (panels, tiles, tables, verdict area) in place and ready to wire up
  - Globe: placeholder viewport where Cesium will go, with the overlay panels and the globe/chart toggle
  - Data: placeholder table area where AG Grid will go, with the toolbar and filter chips
  - Classify: keep the working form, restyled with the idle → classifying → result states
- [ ] **States:** loading, empty and error styles defined once and used on every page
- **Not in Phase 0:** Cesium, AG Grid, new API routes, model changes

### Phase 1 onward

1. **Profile the data** (ask before downloading)
   - [ ] Download CelesTrak SATCAT CSV once (local only, not committed)
   - [ ] Counts: in orbit, by type, by operational status, UNK, unknown-status payloads
   - [ ] Confirm column names and `OPS_STATUS_CODE` coverage
2. **Model**
   - [ ] Definition C labels, in-orbit filter, launch-grouped split
   - [ ] Random vs. grouped split comparison, baseline, per-kind recall
   - [ ] Write `report.json`; load the model in Flask; named-field `/predict`
3. **Data layer**
   - [ ] Mongo `objects` + `catalog_snapshots` (+ `models` if option 2)
   - [ ] Pull job (SATCAT + 4 GP groups) and admin endpoint
   - [ ] Batch-score all in-orbit objects
4. **Data page:** AG Grid infinite row model + pagination, filters, search
5. **Classify page:** restyle + catalog pick + catalog-vs-prediction check
6. **Findings page:** driven by `report.json`
7. **Overview page:** summary endpoint + tiles + recent classifications
8. **Globe page:** Cesium (lazy), satellite.js worker, layers, Kessler mode, scatter toggle
9. **Polish:** states, warm-up, accessibility, README, tests, demo run-through

---

## 10. Open questions

- [ ] **Training approach:** option 1, 2 or 3? Does the professor want to see it train?
- [ ] Quirky touches B and E: yes or no?
- [ ] Deploy target: confirm Heroku, and whether Mongo is on Atlas
- [ ] How "recent classifications" are stored (per user? global?)
- [ ] Real per-prediction explanations for "what pushed the verdict" (SHAP or tree contributions), or drop that panel
- [ ] Whether CelesTrak's `OPS_STATUS_CODE` is complete enough for definition C (answered by step 1)

---

## 11. Design notes (what to avoid)

Lessons from the mockup rounds:
- **More detail, not less.** Stripping text and panels made it feel empty. Richness should come from real content: real object names, real numbers, tooltips, states, cross-links.
- **Avoid generic copy.** Use domain wording ("sun-synchronous", "Fengyun-1C debris", "contact lost 2012") instead of filler ("Mission Control", "Awaiting input").
- **No filler panels.** Every panel shows real data or does something.
- **Honest labeling.** Mark approximations, sample data and data limits on the page itself.

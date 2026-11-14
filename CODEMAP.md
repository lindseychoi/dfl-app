# Code Map: Is It Trash

A map of where things live and how they connect. Snapshot of `main` at commit `b7d7041`.
For *why* decisions were made, see [`plan.md`](plan.md). For setup and commands, see [`README.md`](README.md).

**What it is:** a web app that labels objects in Earth orbit as TRASH / NOT TRASH from four orbital values (perigee, apogee, inclination, period), using the CelesTrak SATCAT. Built on a JWT-auth full-stack starter (Angular + Express + Flask).

## 1. Architecture

```
Browser ── Angular 21 (:4200)
              │  /api/* proxied in dev (frontend/proxy.conf.json)
              ▼
          Express 5 API (:3000)  ──►  MongoDB (users, objects, snapshots)
              │  server-to-server, header X-API-Key = ML_API_KEY
              ▼
          Flask ML service (:8000)   (placeholder model: mean of features)
```

- The browser never talks to Flask. Express authenticates, validates, then proxies.
- Production: one Heroku dyno runs Express, which also serves the built Angular app. Flask deploys separately (`ml/Procfile`, gunicorn).
- Three independent packages, no shared code between them: `backend/`, `frontend/`, `ml/`. Each has its own dependencies.

## 2. Repository layout

```
dfl-app/
├── backend/            Express + TypeScript + Mongoose API
├── frontend/           Angular 21 standalone-component SPA
├── ml/                 Flask service + frozen training data
├── space_debris_classifier.py   Standalone sklearn training CLI (not wired into ml/ yet)
├── plan.md             Design doc and build checklist (§9) — the source of truth for what's next
├── Makefile            install / dev / build / test / seed
├── package.json        Root: Heroku build (`heroku-postbuild`) and `start`
├── .github/workflows/ci.yml   CI: backend+frontend job, ML job
├── *-wireframe.png     Six page wireframes (login, overview, globe, classify, data, report)
├── IsItTrash.txt       Original brief that produced space_debris_classifier.py
└── resources/          (untracked) course report .docx, deliverable-1 draft, project overview PDF
```

## 3. Backend: `backend/src/`

Layering: **routes → controllers → services → models**. Routes only map URLs, controllers read the request, services hold the rules and throw `AppError`, models hold the schema.

| File | Role |
|---|---|
| `main.ts` | Entry. `cors`, JSON parsing, mounts `/api/v1`, serves Angular `dist` in production, error handler last, then connects to Mongo and listens. |
| `app/routes/index.ts` | `apiRouter`. `GET /health` (public), `/auth` (public + `/me`), `/ml` behind `authenticate`. Comment marks where new routers mount. |
| `app/routes/auth.routes.ts` | `POST /login`, `GET /me` (authenticated) |
| `app/routes/ml.routes.ts` | `GET /health`, `POST /predict` |
| `app/controllers/auth.controller.ts` | Checks email/password are strings; calls `auth.service` |
| `app/controllers/ml.controller.ts` | Checks `features` is a non-empty number array; calls `ml.service` |
| `app/services/auth.service.ts` | bcrypt compare, signs JWT (8h), `me()`. Exports `SALT_ROUNDS` (reused by seed). |
| `app/services/ml.service.ts` | `callMl()`: `fetch` to `ML_URL` with `X-API-Key`, 30 s timeout. Maps ML errors: 4xx keeps status, down/5xx/401/403 → 502 (a 401 would log the user out in the UI). Exposes `health()`, `predict(features)`. |
| `app/models/user.model.ts` | `User` schema: `email` (unique), `passwordHash` (`select: false`), `role` (`admin` \| `user`) |
| `app/models/space-object.model.ts` | `SpaceObject` → `objects` collection: every SATCAT column typed, plus `inOrbit`, `hasOrbitalValues`, `regime`, `label`, `launchGroup`; `prediction`/`orbit` for later steps. Timestamps `firstSeenAt`/`updatedAt`. |
| `app/models/snapshot.model.ts` | `Snapshot` → `snapshots`: one record per seed or pull (status, counts, `dataAsOf`, error) |
| `app/services/catalog.service.ts` | Data in. Loads `shared/trash-definition.json`; `labelFor`, `regimeFor`, `parseSatcat` (refuses bad files loudly), `upsertObjects` (bulkWrite, 1,000 at a time, catalog fields only), `importSatcat`, `recordSnapshot` |
| `app/services/object.service.ts` | Reads for `/objects*` and `/summary`. Caches the big list JSON per latest snapshot; `clearObjectCache()` for writers outside a snapshot. |
| `app/controllers/object.controller.ts` | List, orbits, one object (NORAD ID check), summary. Lists go out as prebuilt JSON with ETag + `no-cache`. |
| `app/routes/object.routes.ts`, `summary.routes.ts` | `/objects`, `/objects/orbits` (before `/:noradId`), `/objects/:noradId`; `/summary` |
| `middleware/auth.ts` | `authenticate` (Bearer JWT → `req.user`), `authorize(...roles)` (403) |
| `middleware/error-handler.ts` | `AppError` class and the single `errorHandler` → `{ status: 'error', message }` |
| `scripts/seed.ts` | Admin from `SEED_ADMIN_*` (skipped if unset), then the frozen SATCAT into `objects` (skipped if it has data, unless `--force`) |
| `app/services/catalog.service.spec.ts` | 41 Jest tests (ts-jest, `backend/jest.config.js`); specs are excluded from `dist` by `tsconfig.build.json` |

Env: `MONGODB_URI`, `PORT`, `JWT_SECRET`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `ML_URL`, `ML_API_KEY` (see `backend/.env.example`).

## 4. Frontend: `frontend/src/app/`

Standalone components, signals, inline templates/styles (one file per page).

| Path | Role |
|---|---|
| `main.ts`, `app.config.ts` | Bootstrap; providers: router, `HttpClient` with `authInterceptor` |
| `app.routes.ts` | Routes. `''` Login (`guestGuard`); `overview`, `classify`, `data`, `findings` (`authGuard`); `globe` (lazy-loaded so Cesium downloads only when opened); `admin` (`authGuard` + `adminGuard`) |
| `app.ts` / `app.html` / `app.scss` | Shell: sidebar nav, ML status dot (calls `/ml/health` on login, which also wakes a sleeping host), user + logout |
| `guards/auth.guard.ts` | `authGuard`, `adminGuard`, `guestGuard` |
| `interceptors/auth.interceptor.ts` | Adds `Bearer` token to `/api/v1` calls; on 401 (outside `/auth`) logs out |
| `services/auth.service.ts` | Login state in signals + `localStorage` (`dfl-app.token/role/email`). Exports `API_URL = '/api/v1'` |
| `services/ml.service.ts` | `health()`, `predict(features)` |
| `services/catalog.service.ts` | `orbits()` → `GET /objects/orbits` (**backend route doesn't exist yet**) |
| `models/` | `user.model.ts`, `ml.model.ts`, `orbit.model.ts` (`OrbitObject`, `OrbitGroup`; mirrors the contract in plan.md §5) |
| `components/confirm-dialog.ts` | `ConfirmDialog` + helpers `confirmAction()` / `alertAction()` (alert reuses an open dialog) |

### Pages: `pages/`

| Page | State |
|---|---|
| `login/login.ts` | **Done.** Landing hero with animated rings + sign-in form |
| `classify/classify.ts` | **Works end to end** (Angular → Express → Flask). Sends `[perigee, apogee, inclination, period]`, shows the raw placeholder output. No TRASH/NOT TRASH verdict yet. Catalog search input is disabled. |
| `globe/globe.ts` | **Built, waiting on data.** Cesium widget with a dark sphere, coastlines from `public/data/coastlines.json`, point per object colored by prediction → catalog label → unknown. Layer toggles, Kessler mode, click-to-select, fly-in + idle spin. Shows "No positions yet" on a 404. Chart toggle is a placeholder. |
| `globe/orbit.worker.ts` | Web worker: `satellite.js` SGP4 from OMM elements → Earth-fixed x/y/z (meters) in a `Float64Array`; NaN where propagation fails. Main thread asks every 5 s. |
| `overview/overview.ts` | Placeholder tiles and panels (needs `/summary`) |
| `data/data.ts` | Placeholder (AG Grid not installed; filter chips and search are inert) |
| `findings/findings.ts` | Static copy + placeholders (needs `report.json`) |
| `admin/admin.ts` | Example admin-only page |

### Styling: `src/styles.scss`, `src/styles/`

- `styles.scss`: Material dark theme (cyan primary, violet tertiary, Space Grotesk) + dialog overrides.
- `_tokens.scss`: CSS custom properties (colors, radii, fonts). Cesium colors in `globe.ts` duplicate three of these as hex.
- `_base.scss`: page basics, two-layer starfield, keyframes (`drift`, `pulse`, `rise`, `spin`), reduced-motion.
- `_components.scss`: shared classes: `.panel`, `.tiles/.tile`, `.btn`, `.chip`, `.field/.input`, `.dot`, `.tip` (tooltip), `.placeholder`.

### Build config

`angular.json` copies Cesium's `Workers/Assets/ThirdParty` to `/cesium/` (`index.html` sets `CESIUM_BASE_URL`), uses `tsconfig.worker.json` for `*.worker.ts`, and lists CommonJS allowlist entries Cesium needs. Tests: Vitest via `ng test` (`app.spec.ts`, 2 tests).

## 5. ML service: `ml/`

Same layering as the backend: **routers (Flask blueprints) → services → schemas**.

| File | Role |
|---|---|
| `app/__init__.py` | `create_app()`: `GET /health` (public), registers `predict.bp`, registers error handlers |
| `app/routers/predict.py` | `POST /predict`; blueprint-level `before_request(require_api_key)` |
| `app/services/predict.py` | **Placeholder**: returns the mean of the features. Replace with `joblib.load(MODELS_DIR / ...)` |
| `app/schemas.py` | Pydantic `PredictRequest { features: list[float] (min 1) }`, `PredictResponse { prediction: float }` |
| `app/security.py` | `require_api_key()`: constant-time compare of `X-API-Key`; skipped when `ML_API_KEY` is empty |
| `app/errors.py` | All errors as `{ "detail": ... }`: 422 for Pydantic, HTTP errors keep their code, else 500 |
| `app/config.py` | Loads `ml/.env`; `ML_API_KEY`, `MODELS_DIR` |
| `scripts/profile_catalog.py` | Prints SATCAT counts and the trash-label breakdown (`python scripts/profile_catalog.py data/satcat-*.csv`) |
| `data/satcat-2026-11-03.csv` | Frozen CelesTrak SATCAT snapshot (71,231 rows) the team trains on. Only this file under `data/` is tracked. |
| `models/` | Empty (`.gitkeep`); trained models go here |
| `tests/test_main.py` | 6 pytest tests: health, predict, 422, API key, bad JSON, 404 |

Repo-root `space_debris_classifier.py` is the training CLI (`train --csv ...` / `predict --perigee ...`): `RandomForest` pipeline over `PERIGEE, APOGEE, INCLINATION, PERIOD` with a dummy baseline; saves `debris_model.joblib`. It is **not** called by `ml/app`.

## 6. Key flows

**Login.** `Login` → `AuthService.login()` → `POST /auth/login` → `auth.controller` → `auth.service` (bcrypt + JWT) → token/role/email saved to signals and `localStorage` → navigate to `/overview`.

**Any authenticated call.** `authInterceptor` adds the Bearer token → `authenticate` middleware verifies it → handler. A 401 anywhere except `/auth` logs the user out.

**Classify.** `Classify.submit()` → `MlService.predict([p, a, i, T])` → `POST /ml/predict` → `ml.controller` (shape check) → `ml.service.callMl()` → Flask `POST /predict` (API key, Pydantic) → `predict_service.predict()` → `{ prediction }` back up the chain. Errors surface as `error.error.message`.

**Globe.** `Globe` → `CatalogService.orbits()` → `OrbitObject[]` → one `PointPrimitive` per object; elements posted to `orbit.worker`; worker returns positions every 5 s; `restyle()` applies layer/Kessler visibility and colors.

## 7. API surface

Everything is under `/api/v1`.

| Route | Status |
|---|---|
| `GET /health` | ✅ public |
| `POST /auth/login`, `GET /auth/me` | ✅ |
| `GET /ml/health`, `POST /ml/predict` | ✅ authenticated; body is still `{ features: number[] }` |
| `GET /objects`, `/objects/:noradId`, `/objects/orbits` | ✅ authenticated; `/objects/orbits` returns `[]` until the first pull |
| `GET /objects/scatter` | ⏳ planned (plan.md §5) |
| `GET /summary` | ✅ authenticated |
| `GET /report` | ⏳ planned |
| `POST /admin/catalog/pull`, `GET /admin/catalog/pulls/:id` | ⏳ planned |

ML service: `GET /health` ✅ public, `POST /predict` ✅ keyed. Planned: `POST /predict/batch`, `GET /model/info`.

Error shapes: Express `{ status: 'error', message }`; Flask `{ detail }` (Express translates it).

## 8. Where to look

| I want to… | Go to |
|---|---|
| Add a backend resource | README "Adding a resource"; mount in `backend/src/app/routes/index.ts` |
| Swap in the real model | `ml/app/services/predict.py` (+ `schemas.py`, `ml.controller.ts`, `frontend/.../ml.model.ts` if shapes change) |
| Change the trash rule | `shared/trash-definition.json` (Express reads it; the training script should too). `ml/scripts/profile_catalog.py` still hard-codes it. Re-seed with `--force` to relabel. |
| Change colors or fonts | `frontend/src/styles/_tokens.scss` (and the hex copies in `globe.ts`) |
| Change what the globe plots | `globe.ts` (`isTrash`, `restyle`) and `orbit.worker.ts` |
| Change auth rules | `backend/src/middleware/auth.ts`, `frontend/src/app/guards/` |
| See the next tasks | `plan.md` §9 |

## 9. Status and gotchas

Not built yet (per `plan.md`): the catalog pull and globe positions (step 2b), `/objects/scatter`, AG Grid, the trained model, `report.json`.

Things worth knowing before you change code:

- **`README.md` is partly stale.** It still describes "Home" and "Predict" pages (now Overview and Classify) and doesn't mention the Globe, Cesium or the planned catalog work. Its test counts (2 frontend, 6 ML, 0 backend) are still accurate.
- **`space_debris_classifier.py` disagrees with the plan's trash rule.** It labels rocket bodies as *not* debris (0); plan.md §4 counts them as trash. It also falls back to a random split, because NORAD IDs never repeat, so the `GroupShuffleSplit` branch never runs; plan.md says to group by launch. Fixes are listed in plan.md §4.
- **Feature order is a contract.** Classify sends `[perigee, apogee, inclination, period]`, matching `FEATURES` in the classifier script. Plan.md §5 changes `/ml/predict` to named fields.
- **The trash rule is read from `shared/trash-definition.json` at a path relative to the compiled file** (four levels up from `app/services/`), so `shared/` must ship next to `backend/`. The seed finds the CSV the same way (`ml/data/`).
- **`backend/src/main.ts` starts the server on import** (it calls `listen` at module load and exports `app`), so it can't be imported by tests as-is.
- **The parent folder is a different, earlier direction.** `../CLAUDE.md`, `../fetch_data.py`, `../viability.py`, `../label_options.py` describe a Space-Track decay-prediction target and a Node + Flask architecture. That is outside this repo; `plan.md` replaced it with CelesTrak and the trash classifier.

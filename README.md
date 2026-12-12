# DFL App

**Is It Trash** categorizes objects in Earth orbit as trash or not trash from their orbit alone, using the public CelesTrak satellite catalog. It's a full-stack app with an Angular + Angular Material frontend, an Express + MongoDB API, and a Python (Flask) service for machine learning. Design decisions and the build checklist are in [`plan.md`](plan.md).

Built by **Lindsey Choi**, **Forrest Miller** and **Des**.

What's in it so far:

- JWT login with bcrypt password hashing, and `admin` and `user` roles
- The CelesTrak catalog (71,231 objects) in MongoDB, each labeled trash, not trash or unknown by the rule in `shared/trash-definition.json`, and served to the frontend through `/objects` and `/summary`
- A seed script that creates the admin login, loads the frozen catalog snapshot, and scores it with the model
- An Angular app with a dark theme: login page, sidebar, route guards, an interceptor that adds the token and logs out on a 401, and the Overview, Categorize (the globe, plus its Categorize dialog), Data, Findings and Glossary pages (most still placeholders)
- A Cesium globe that plots objects from their CelesTrak orbital elements, with positions computed in a web worker. It has no data until the first catalog pull.
- A Python ML service with the trained random forest (v1, committed in `ml/models/`): `/predict` for custom orbits, `/predict/batch` for one or more catalog objects, and `/model/info` and `/model/report`
- CI (GitHub Actions) for all three parts, and a Heroku build script

## How I set it up

- **Layered backend.** Every resource goes route → controller → service → model. Routes only map URLs, controllers only handle the request and response, services hold the rules, and models hold the schema. That way every new resource looks the same and is easy to find. The Python service follows the same idea: blueprints (in `routers/`) → services → schemas, and its errors come back as JSON just like the API's.
- **One error path.** Services throw `AppError` with a status code, and a single error handler turns every error into the same JSON shape. The frontend shows that message with `alertAction`, so errors look the same everywhere, including errors that come from the ML service.
- **Auth handled once.** The `authenticate` and `authorize` middleware protect routes on the server. On the client, the guards protect pages and the interceptor attaches the token, so individual pages never deal with tokens.
- **The ML service stays behind the API.** The browser never calls Python directly. Angular calls Express, Express checks the login and calls the ML service with a shared `ML_API_KEY`, and the ML service only answers requests with that key. Login, validation, and error handling stay in one place, and the Python side can stay focused on the model.
- **One set of style tokens.** Colors, fonts and radii live as CSS custom properties in `frontend/src/styles/_tokens.scss`, shared classes (panels, tiles, buttons, chips) live in `_components.scss`, and the Material theme is set to match. Pages use those instead of their own styles.

```
Angular (:4200) ──► Express API (:3000) ──► ML service (:8000)
                      │  login check           │  API key check
                      ▼                        ▼
                   MongoDB                 your model
```

## Tech stack

- **Frontend:** Angular 21 (standalone components), Angular Material, TypeScript, Cesium (globe), satellite.js (orbit positions)
- **Backend:** Node.js, Express 5, TypeScript, Mongoose 9
- **ML service:** Python 3.14, Flask, Pydantic (request validation), Gunicorn (production), pytest
- **Database:** MongoDB
- **Data:** CelesTrak SATCAT and GP orbital elements
- **Auth:** JSON Web Tokens, bcrypt
- **CI/CD:** GitHub Actions, Heroku

## Project structure

```
frontend/            Angular app
  src/app/pages/       Login, Overview, Categorize (`pages/globe/`: the globe and its dialog), Data, Findings, Glossary, and an admin-only example page
  src/app/components/  Shared confirm/alert dialog
  src/app/models/      Interfaces and shared constants
  src/app/services/    API calls and login state
  src/app/guards/      Route protection
  src/app/interceptors/  Adds the login token to requests
backend/             Express API
  src/app/routes/      URL to controller mapping
  src/app/controllers/ Request and response handling
  src/app/services/    Business rules (ml.service.ts calls the Python service, catalog.service.ts loads the catalog)
  src/app/models/      Mongoose schemas
  src/middleware/      Login checks and error handling
  src/scripts/         Seed and scoring scripts
shared/              The trash rule (trash-definition.json), read by the backend and training
ml/                  Python ML service (Flask)
  app/__init__.py      create_app(): builds the app and registers blueprints
  app/routers/         Blueprints: URL to service mapping
  app/services/        The model in memory and its predictions
  app/schemas.py       Request and response shapes (Pydantic)
  app/security.py      Shared API key check
  app/errors.py        Turns every error into JSON
  models/              The committed v1 model and its report.json (the fallback)
  data/                Frozen CelesTrak catalog and globe positions (sources and contents: ml/data/README.md)
  training/            Training and evaluation: dataset.py (rows and labels), train.py (models, report.json), release.py
  scripts/             Data profiling and exploration
  tests/               pytest tests
plan.md              Design decisions and the build checklist
.github/workflows/   CI pipeline
```

### Where to look

| I want to… | Go to |
|---|---|
| Add a backend resource | "Adding a resource" below |
| Retrain the model | "The model" below |
| Change the trash rule | `shared/trash-definition.json`, then re-seed with `--force` to relabel, retrain with `make train` (`ml/training/dataset.py` reads the same file), and run `make score`. `ml/scripts/profile_catalog.py` still hard-codes the rule. |
| Change colors or fonts | `frontend/src/styles/_tokens.scss`, plus the hex copies at the top of `globe.ts` |
| Change what the globe plots | `globe.ts` (`verdicts`, `restyle`) and `orbit.worker.ts` |
| Change auth rules | `backend/src/middleware/auth.ts` and `frontend/src/app/guards/` |
| See what's next | `plan.md` §9 |

### How a request flows

- **Login:** the Login page → `AuthService.login()` → `POST /auth/login` → bcrypt check and a signed JWT → token, role and email saved in signals and `localStorage` → Overview.
- **Any logged-in call:** `authInterceptor` adds the token → the `authenticate` middleware checks it → the route. A 401 anywhere except `/auth` logs the user out.
- **Categorize** sends the four orbit values to `POST /ml/predict`. For a selected catalog object, Express also receives the NORAD ID and stores the verdict and model release on the matching object. The globe and Data grid update immediately. If the orbit has changed since selection, the API returns 409. Hand-entered or edited orbits only appear in recent categorizations.
- **Scoring:** `make score` (and the end of `make seed`) → `scoring.service.ts` finds in-orbit objects the loaded model hasn't scored → `POST /predict/batch`, 1,000 at a time → `prediction` and `disagrees` written onto each object → the list cache is cleared.
- **Globe:** `CatalogService.orbits()` → one point per object → the elements go to `orbit.worker.ts`, which sends back positions every 5 seconds → `restyle()` applies the layer toggles and colors.

### Before you change code

- **The model takes named fields.** Everything sends `{ perigee, apogee, inclination, period }`; `ml/app/schemas.py` turns them into the training columns, so order doesn't matter.
- **`shared/` and `ml/data/` must ship next to `backend/`.** The backend finds the trash rule and the seed finds the catalog CSV by paths relative to the compiled files.
- **`backend/src/main.ts` starts the server when it's imported,** so tests can't import `app` from it as it is.

## Getting started

You need Node.js 24, Python 3.14, and a MongoDB database, either local or a MongoDB Atlas connection string.

```bash
make install                          # install backend, frontend, and ML dependencies (creates ml/.venv)
cp backend/.env.example backend/.env  # then fill in the values below
cp ml/.env.example ml/.env
make seed                             # create the admin login and load the catalog
make dev                              # API on :3000, Angular on :4200, ML service on :8000
```

Open http://localhost:4200 and log in with the email and password you set for the admin. The sidebar shows whether the ML service is up, and the Categorize button on the Categorize page's object card runs the model.

### Environment variables

Set these in `backend/.env` and `ml/.env`. Neither file is committed. `backend/.env.example` and `ml/.env.example` explain every value, including how to generate secrets, so start by copying those.

| Variable | File | Purpose |
|----------|------|---------|
| `MONGODB_URI` | backend | MongoDB connection string, including the database name |
| `PORT` | backend | API port, 3000 by default |
| `JWT_SECRET` | backend | Key used to sign login tokens |
| `SEED_ADMIN_EMAIL` | backend | Email for the admin that `make seed` creates |
| `SEED_ADMIN_PASSWORD` | backend | Password for that admin |
| `ML_URL` | backend | Where the ML service runs, `http://localhost:8000` by default |
| `ML_API_KEY` | backend and ml | Shared key between the API and the ML service. Must match in both files. Leave it empty in both to turn the check off locally. |

Running `make seed` again with the same email resets that admin's password. Leave `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` unset to skip the admin step.

The seed also loads the catalog: the frozen snapshot `ml/data/satcat-2026-11-03.csv` (71,231 objects) goes into the `objects` collection, and the load is recorded in `snapshots`. If `objects` already has data, the seed skips the catalog so it can't roll a newer pull back to the Nov 3 file.

Then it loads globe positions: the CelesTrak GP elements frozen in `ml/data/gp-2026-11-15/` (one JSON file per globe layer: active satellites and the Fengyun-1C, Cosmos 2251 and Iridium 33 debris) go onto each object's `orbit`. It skips this if any object already has an orbit. Objects launched after the SATCAT snapshot have no catalog row, so they're skipped.

To load the catalog and positions over existing data, run `npm run seed -- --force` in `backend/`.

### Commands

| Command | What it does |
|---------|--------------|
| `make install` | Install dependencies in `backend/`, `frontend/`, and `ml/.venv` |
| `make dev` | Run the API, the Angular app, and the ML service together |
| `make backend` | Run only the API |
| `make frontend` | Run only the Angular app |
| `make ml` | Run only the ML service, in Flask debug mode (reloads on change) |
| `make build` | Build the backend and frontend |
| `make test` | Run all three test suites |
| `make seed` | Create or update the admin login, load the catalog snapshot into Mongo (skipped if it's already there), then score it if the ML service is running |
| `make train` | Train and compare the models, tune the forest, and publish the release to `ml/models/` plus figures to `resources/figures/`. Slow: it fits hundreds of forests. Needs `requirements-dev.txt` (matplotlib, jsonschema). |
| `make score` | Score the catalog with the model the ML service has loaded (needs `make ml` running) |

## API

All routes are under `/api/v1`.

| Method | Route | Access |
|--------|-------|--------|
| GET | `/health` | Public |
| POST | `/auth/login` | Public |
| GET | `/auth/me` | Logged in |
| GET | `/ml/health` | Logged in (checks the ML service) |
| POST | `/ml/predict` | Logged in. `{ perigee, apogee, inclination, period, noradId? }` → `{ isTrash, confidence, modelVersion }` |
| GET | `/report` | Logged in; the loaded model's `report.json` (Findings) |
| GET | `/objects` | Logged in; in-orbit catalog objects for the Data grid (`?all=true` adds decayed). gzip + ETag. |
| GET | `/objects/orbits` | Logged in; objects with CelesTrak GP elements for the Globe (empty until the first pull) |
| GET | `/objects/:noradId` | Logged in; everything stored for one object |
| GET | `/summary` | Logged in; Overview counts (labels, types, orbit regimes, latest snapshot) |
| GET | `/admin/users` | Admin; every account (email, role, when added), never passwords |
| POST | `/admin/users` | Admin; `{ email, password, role }`, password at least 8 characters, hashed with bcrypt |
| PUT | `/admin/users/:id/password` | Admin; `{ password }`, sets a new one |
| DELETE | `/admin/users/:id` | Admin; refuses your own account and the last admin |

The ML service itself has `GET /health` (public) and `POST /predict` (needs the API key) on http://localhost:8000. Its errors come back as `{ "detail": ... }`, which the API turns into its own error format.

## Adding a resource

This is the checklist I follow when I add something new.

Backend (e.g. `items`):

1. `backend/src/app/models/item.model.ts`: the Mongoose schema
2. `backend/src/app/services/item.service.ts`: queries and business rules; throw `AppError` for 4xx errors
3. `backend/src/app/controllers/item.controller.ts`: read the request, call the service, `next(error)` on failure
4. `backend/src/app/routes/item.routes.ts`: map URLs to controllers; add `authorize('admin')` for admin-only routes
5. Mount it in `backend/src/app/routes/index.ts`: `apiRouter.use('/items', authenticate, itemRouter);`
6. Optional: load data for it in `backend/src/scripts/seed.ts`

Frontend:

1. `frontend/src/app/models/item.model.ts`: the interface
2. `frontend/src/app/services/item.service.ts`: `HttpClient` calls to `${API_URL}/items`
3. `frontend/src/app/pages/items/items.ts`: the page component; show errors with `alertAction`
4. Add the route in `app.routes.ts` with `canActivate: [authGuard]` (plus `adminGuard` if admin-only)
5. Add a link in the sidenav in `app.html`

## The model

A tuned random forest on the four orbital values (300 trees, depth 12, at least 5 objects per leaf), trained by `ml/training/train.py` on the frozen Nov 3 snapshot: in-orbit objects with all four values, labels from `shared/trash-definition.json`, and every split grouped by launch. It's compared against a baseline, Naive Bayes and logistic regression, and its headline score is the grouped 5-fold cross-validation mean (96.0%). The design is in `plan.md` §4.

1. **Train:** `make train` (or `python -m training.train` from `ml/`). It writes the release to `ml/models/`: `model.joblib` (the forest, ~4.5 MB), the two comparison models, `report.json` (checked against `training/report_schema.json`) and `manifest.json` (digests and package versions). It only replaces the old release after the new one reproduces its own reported results.
2. **Load:** the ML service loads `ml/models/model.joblib` at startup, so restart `make ml` after training.
3. **Score:** `make score` writes the new predictions onto the catalog. Only objects the loaded model hasn't scored are sent.

The committed `ml/models/` files are v1, the fallback the service always starts with. Training from the Admin page (plan.md §9, step 9) will add newer versions in Mongo.

scikit-learn, numpy, scipy and joblib are pinned exactly in `ml/requirements.txt`, because a pickled model is only trusted with the versions that wrote it. `ml/tests/test_model_artifact.py` checks the release against them; retrain after changing any of them.

If the inputs or outputs change shape, update `ml/app/schemas.py`, the checks in `backend/src/app/controllers/ml.controller.ts`, and `frontend/src/app/models/ml.model.ts`.

For a second endpoint, add a blueprint in `ml/app/routers/` (copy `predict.py`, including the `bp.before_request(require_api_key)` line), register it in `create_app()` in `ml/app/__init__.py`, and add a matching function in `backend/src/app/services/ml.service.ts`.

## Tests

```bash
make test
```

Frontend tests cover the app shell and the Categorize dialog, including updates to the globe and Data grid. The ML service has 26 pytest tests: the routes (health, predict, batch, model info and report, input validation, no model loaded, the API key check, JSON errors) against a small model trained on the real snapshot, plus training itself (every label case, settings checks, the plan's row counts, and the report's contents). The backend has Jest tests for catalog parsing (`backend/src/app/services/catalog.service.spec.ts`: every trash-label case, in-orbit rules, typed values, refusing bad files, orbit regimes, and the plan's counts from the frozen snapshot), the approximate positions for unknowns, and the scoring rules. Backend specs sit next to the code as `*.spec.ts` and are left out of the build by `backend/tsconfig.build.json`.

## CI/CD and deployment

A GitHub Actions workflow (`.github/workflows/ci.yml`) installs, builds, and tests the backend and frontend, and installs and tests the ML service, on every push and pull request to `main`.

In production one Heroku dyno runs the Express server, which also serves the built Angular app. Set these Heroku config vars:

| Variable | Value |
|----------|-------|
| `MONGODB_URI` | Atlas connection string, including the database name |
| `JWT_SECRET` | A long random string |
| `NODE_ENV` | `production` |
| `ML_URL` | The ML service's URL |
| `ML_API_KEY` | A long random string, the same one the ML service uses |

After the first deploy, create the admin login by running this in a Heroku console, with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` set temporarily:

```bash
node backend/dist/scripts/seed.js
```

Remove those two variables afterward.

The ML service deploys separately, as its own Python web service with `ml/` as its root directory. `ml/Procfile` has the start command (`gunicorn "app:create_app()" --bind 0.0.0.0:$PORT`). Gunicorn only runs on Linux/macOS, which is why local development on Windows uses `make ml` (`flask run`) instead. It loads the committed v1 model at startup, so it can answer as soon as it's up. Set `ML_API_KEY` there to the same value as on the API. Since the service is reachable on its own URL, the key is what keeps anyone but the API from calling it, so don't leave it empty in production.

## License

Copyright Lindsey Choi (2026). Licensed under [PolyForm Noncommercial 1.0.0](LICENSE).

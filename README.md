# DFL App

**Is It Trash** categorizes objects in Earth orbit as trash or not trash from their orbit alone, using the public CelesTrak satellite catalog. It's a full-stack app with an Angular + Angular Material frontend, an Express + MongoDB API, and a Python (Flask) service for machine learning. Design decisions and the build checklist are in [`plan.md`](plan.md).

Built by **Lindsey Choi**, **Forrest Miller** and **Des**.

What's in it so far:

- JWT login with bcrypt password hashing, and `admin` and `user` roles
- The CelesTrak catalog (71,231 objects) in MongoDB, each labeled trash, not trash or unknown by the rule in `shared/trash-definition.json`, and served to the frontend through `/objects` and `/summary`
- A seed script that creates the admin login and loads the frozen catalog snapshot
- An Angular app with a dark theme: login page, sidebar, route guards, an interceptor that adds the token and logs out on a 401, and the Overview, Categorize (the globe, plus its Categorize dialog), Data and Findings pages (most still placeholders)
- A Cesium globe that plots objects from their CelesTrak orbital elements, with positions computed in a web worker. It has no data until the first catalog pull.
- A Python ML service with a `/predict` endpoint, wired all the way through to the Categorize dialog. The model is a placeholder until training.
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
  src/app/pages/       Login, Overview, Categorize (`pages/globe/`: the globe and its dialog), Data, Findings, and an admin-only example page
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
  src/scripts/         Seed script
shared/              The trash rule (trash-definition.json), read by the backend and training
ml/                  Python ML service (Flask)
  app/__init__.py      create_app(): builds the app and registers blueprints
  app/routers/         Blueprints: URL to service mapping
  app/services/        Model logic (replace the placeholder here)
  app/schemas.py       Request and response shapes (Pydantic)
  app/security.py      Shared API key check
  app/errors.py        Turns every error into JSON
  models/              Trained model files
  data/                Frozen CelesTrak catalog and globe positions (sources and contents: ml/data/README.md)
  scripts/             Data profiling
  tests/               pytest tests
space_debris_categorizer.py   Training script (not wired into ml/app yet)
plan.md              Design decisions and the build checklist
.github/workflows/   CI pipeline
```

### Where to look

| I want to… | Go to |
|---|---|
| Add a backend resource | "Adding a resource" below |
| Swap in the real model | "Adding a model" below |
| Change the trash rule | `shared/trash-definition.json`, then re-seed with `--force` to relabel and retrain with `space_debris_categorizer.py`, which reads the same file. `ml/scripts/profile_catalog.py` still hard-codes the rule. |
| Change colors or fonts | `frontend/src/styles/_tokens.scss`, plus the hex copies at the top of `globe.ts` |
| Change what the globe plots | `globe.ts` (`isTrash`, `restyle`) and `orbit.worker.ts` |
| Change auth rules | `backend/src/middleware/auth.ts` and `frontend/src/app/guards/` |
| See what's next | `plan.md` §9 |

### How a request flows

- **Login:** the Login page → `AuthService.login()` → `POST /auth/login` → bcrypt check and a signed JWT → token, role and email saved in signals and `localStorage` → Overview.
- **Any logged-in call:** `authInterceptor` adds the token → the `authenticate` middleware checks it → the route. A 401 anywhere except `/auth` logs the user out.
- **Categorize:** `CategorizeDialog.submit()` → `POST /ml/predict` → `ml.controller` checks the shape → `ml.service` calls Flask with the API key → `predict()` → the result comes back the same way.
- **Globe:** `CatalogService.orbits()` → one point per object → the elements go to `orbit.worker.ts`, which sends back positions every 5 seconds → `restyle()` applies the layer toggles, Kessler mode and colors.

### Before you change code

- **Feature order is a contract.** The Categorize dialog sends `[perigee, apogee, inclination, period]`, the same order as `FEATURES` in `space_debris_categorizer.py`.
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
| `make seed` | Create or update the admin login, then load the catalog snapshot into Mongo (skipped if it's already there) |

## API

All routes are under `/api/v1`.

| Method | Route | Access |
|--------|-------|--------|
| GET | `/health` | Public |
| POST | `/auth/login` | Public |
| GET | `/auth/me` | Logged in |
| GET | `/ml/health` | Logged in (checks the ML service) |
| POST | `/ml/predict` | Logged in; body `{ "features": [1, 2.5, -3] }` |
| GET | `/objects` | Logged in; in-orbit catalog objects for the Data grid (`?all=true` adds decayed). gzip + ETag. |
| GET | `/objects/orbits` | Logged in; objects with CelesTrak GP elements for the Globe (empty until the first pull) |
| GET | `/objects/:noradId` | Logged in; everything stored for one object |
| GET | `/summary` | Logged in; Overview counts (labels, types, orbit regimes, latest snapshot) |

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

## Adding a model

1. Add your libraries (e.g. `scikit-learn`, `pandas`, `joblib`) to `ml/requirements.txt`, then run `make install`.
2. Save the trained model in `ml/models/` (e.g. `model.joblib`).
3. Replace the placeholder in `ml/app/services/predict.py`: load the model once at import time, and call it in `predict()`. The comment in that file shows how.
4. If the inputs or outputs change shape, update `ml/app/schemas.py`, the checks in `backend/src/app/controllers/ml.controller.ts`, and `frontend/src/app/models/ml.model.ts`.

For a second endpoint, add a blueprint in `ml/app/routers/` (copy `predict.py`, including the `bp.before_request(require_api_key)` line), register it in `create_app()` in `ml/app/__init__.py`, and add a matching function in `backend/src/app/services/ml.service.ts`.

## Tests

```bash
make test
```

The frontend has two unit tests and the ML service has six (health, predict, input validation, the API key check, and JSON errors for bad JSON and unknown routes). The backend has 41 Jest tests for catalog parsing (`backend/src/app/services/catalog.service.spec.ts`): every trash-label case, in-orbit rules, typed values, refusing bad files, orbit regimes, and the plan's counts from the frozen snapshot. Backend specs sit next to the code as `*.spec.ts` and are left out of the build by `backend/tsconfig.build.json`.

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

The ML service deploys separately, as its own Python web service with `ml/` as its root directory. `ml/Procfile` has the start command (`gunicorn "app:create_app()" --bind 0.0.0.0:$PORT`). Gunicorn only runs on Linux/macOS, which is why local development on Windows uses `make ml` (`flask run`) instead. Set `ML_API_KEY` there to the same value as on the API. Since the service is reachable on its own URL, the key is what keeps anyone but the API from calling it, so don't leave it empty in production.

## License

Copyright Lindsey Choi (2026). Licensed under [PolyForm Noncommercial 1.0.0](LICENSE).

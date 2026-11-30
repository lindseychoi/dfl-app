.DEFAULT_GOAL := help
.PHONY: help install dev backend frontend ml build test seed train score

# The ML service runs from a virtual environment in ml/.venv. Windows puts its python in Scripts/, everything else in bin/.
ifeq ($(OS),Windows_NT)
  PYTHON ?= python
  VENV_PY := ml/.venv/Scripts/python
else
  PYTHON ?= python3
  VENV_PY := ml/.venv/bin/python
endif

help:
	@echo dfl-app commands:
	@echo   make install   Install backend, frontend, and ML dependencies
	@echo   make dev       Run the API, Angular, and the ML service together
	@echo   make backend   Run only the API on http://localhost:3000
	@echo   make frontend  Run only Angular on http://localhost:4200
	@echo   make ml        Run only the ML service on http://localhost:8000
	@echo   make build     Build backend and frontend
	@echo   make test      Run backend, frontend, and ML tests
	@echo   make seed      Create or update the admin user and seed data
	@echo   make train     Train and evaluate the models, then publish ml/models and the report figures
	@echo   make score     Score the catalog with the model the ML service has loaded

install:
	npm --prefix backend install
	npm --prefix frontend install
	$(PYTHON) -m venv ml/.venv
	$(VENV_PY) -m pip install -r ml/requirements-dev.txt

dev:
	$(MAKE) -j3 backend frontend ml

backend:
	npm --prefix backend run dev

frontend:
	npm --prefix frontend start

ml:
	cd ml && "$(abspath $(VENV_PY))" -m flask --app app run --debug --port 8000

build:
	npm --prefix backend run build
	npm --prefix frontend run build

test:
	npm --prefix backend test
	npm --prefix frontend test -- --watch=false
	cd ml && "$(abspath $(VENV_PY))" -m pytest

seed:
	npm --prefix backend run seed

train:
	cd ml && "$(abspath $(VENV_PY))" -m training.train

score:
	npm --prefix backend run score

.DEFAULT_GOAL := help
.DELETE_ON_ERROR:

###########################################################
#                  Tools and local paths                  #
###########################################################

NODE ?= node
NPM ?= npm
PYTHON ?= python3.12
DOTNET ?= dotnet

RUFF_VERSION = 0.17.6

VENV_PYTHON := .venv/bin/python
RUFF_ENV := .build/ruff-$(RUFF_VERSION)
RUFF := $(RUFF_ENV)/bin/ruff

###########################################################
#                   Help and local setup                  #
###########################################################

.PHONY: help setup deps deps-js deps-python signing check-python

help: ## Show available commands.
	@awk 'BEGIN {FS = ":.*## "} /^[-a-z]+:.*## / {printf "  %-15s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: deps signing ## Install both sets of dependencies and prepare local signing.

deps: deps-js deps-python ## Install the dependencies from both lockfiles.

deps-js: ## Install locked JavaScript dependencies.
	$(NPM) ci

deps-python: ## Create .venv and install locked Python dependencies.
	@if [ ! -x "$(VENV_PYTHON)" ]; then "$(PYTHON)" -m venv .venv; fi
	@"$(VENV_PYTHON)" -m pip --version >/dev/null 2>&1 || "$(VENV_PYTHON)" -m ensurepip
	"$(VENV_PYTHON)" -m pip install -r requirements.lock

signing: ## Prepare or reuse the persistent macOS signing identity.
	$(NODE) scripts/signing.cjs --setup

check-python:
	@"$(VENV_PYTHON)" -c 'from importlib.util import find_spec; raise SystemExit(any(find_spec(name) is None for name in ("mlx", "parakeet_mlx", "mlx_whisper", "pypdf")))' 2>/dev/null || \
		{ echo 'Python runtime is incomplete. Run make deps-python.' >&2; exit 1; }

###########################################################
#                 Development and builds                  #
###########################################################

.PHONY: dev dev-ui build-native build build-app install run

dev: check-python build-native ## Run Electron from source with separate development data.
	ARTEMIO_DATA_DIR="$(CURDIR)/.build/dev" $(NPM) start

dev-ui: check-python build-native ## Open the UI fixture with a sample conversation.
	ARTEMIO_DATA_DIR="$(CURDIR)/.build/dev-ui" $(NPM) start -- --ui-fixture

build-native: ## Compile the Swift capture helper.
	$(NODE) scripts/build.cjs --native-only

build: build-app ## Build a signed .app under .build/package.

build-app: check-python
	$(NPM) run build -- --package-only

install: check-python ## Update the installed .app in place or install it in ~/Applications.
	$(NPM) run build

run: ## Open the installed Artёmio app.
	$(NODE) scripts/macos-install.cjs --run

###########################################################
#                          Tests                          #
###########################################################

.PHONY: test test-js test-native test-asr

test: test-js test-native ## Run the JavaScript and native Swift suites on macOS.

test-js: ## Run the offline JavaScript suite.
	$(NPM) test

test-native: ## Run the native Swift audio tests.
	$(NPM) run test:native

test-asr: check-python ## Test the local Parakeet lifecycle with WAV=/path/to/speech.wav.
	@test -n "$(WAV)" && test -f "$(WAV)" || { echo 'Pass WAV=/path/to/speech.wav (mono, 16 kHz PCM).' >&2; exit 1; }
	$(NODE) tests/smoke/audio-idle.cjs "$(WAV)"

.PHONY: mutation mutation-js mutation-dry-run

mutation: mutation-js ## Run mutation tests on the JavaScript core.

mutation-js: ## Run Stryker. Set MUTATE to a source path or glob to narrow the run.
	$(NPM) run mutation -- $(if $(MUTATE),--mutate "$(MUTATE)")

mutation-dry-run: ## Check the Stryker sandbox and baseline tests before running mutants.
	$(NPM) run mutation -- --dryRunOnly --tempDirName .build/stryker-dry-tmp $(if $(MUTATE),--mutate "$(MUTATE)")

###########################################################
#                        Linters                          #
###########################################################

.PHONY: check lint lint-js lint-css lint-html lint-python lint-swift lint-windows

check: lint test ## Run the default linters and offline tests on macOS.

lint: lint-js lint-css lint-html lint-python lint-swift ## Lint app sources and type-check Swift on macOS.

lint-js: ## Run Oxlint on the application, scripts and tests.
	$(NPM) run lint:js

lint-css: ## Check the renderer stylesheets with Stylelint.
	$(NPM) run lint:css

lint-html: ## Validate renderer markup and accessibility with HTML Validate.
	$(NPM) run lint:html

lint-python: $(RUFF) ## Run Ruff on the Python workers.
	"$(RUFF)" check src scripts

$(RUFF):
	@if [ -x "$(VENV_PYTHON)" ]; then "$(VENV_PYTHON)" -m venv "$(RUFF_ENV)"; \
		else "$(PYTHON)" -m venv "$(RUFF_ENV)"; fi
	"$(RUFF_ENV)/bin/python" -m pip --disable-pip-version-check install "ruff==$(RUFF_VERSION)"

lint-swift: ## Type-check the native capture helper.
	$(NODE) scripts/compile-capture.cjs

lint-windows: ## Run the .NET 9 analyzers on the Windows capture helper.
	$(DOTNET) build native/windows/Capture.csproj --artifacts-path .build/lint-windows -p:AnalysisLevel=9-recommended -warnaserror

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

.PHONY: pr dev dev-ui build-native build build-app dmg install run

# Make treats the number in "make pr 123" as another goal. Consume only a
# validated number here so a typo cannot run a second target such as "install".
ifneq ($(filter pr,$(MAKECMDGOALS)),)
pr_args := $(strip $(MAKECMDGOALS) $(PR))
ifeq ($(shell printf '%s\n' '$(subst ','"'"',$(pr_args))' | grep -E '^pr [1-9][0-9]*$$'),)
$(error Usage: make pr 123)
endif
export PR := $(word 2,$(pr_args))
$(PR): ; @:
endif

pr: ## Create or reuse a PR worktree tracking the author's branch (make pr 123).
	@$(NODE) scripts/pr-worktree.cjs

dev: check-python build-native ## Run Electron from source with separate development data.
	ARTEMIO_DATA_DIR="$(CURDIR)/.build/dev" $(NPM) start

dev-ui: check-python build-native ## Open the UI fixture with a sample conversation.
	ARTEMIO_DATA_DIR="$(CURDIR)/.build/dev-ui" $(NPM) start -- --ui-fixture

build-native: ## Compile the native macOS helpers.
	$(NODE) scripts/build.cjs --native-only

build: build-app ## Build a signed .app under .build/package.

dmg: build-app ## Package the app and the global artemio-cli command in a macOS installer.
	$(NODE) scripts/build-dmg.cjs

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

test-native: ## Run the native macOS tests.
	$(NPM) run test:native

test-asr: check-python ## Test the local Parakeet lifecycle with WAV=/path/to/speech.wav.
	@test -n "$(WAV)" && test -f "$(WAV)" || { echo 'Pass WAV=/path/to/speech.wav (mono, 16 kHz PCM).' >&2; exit 1; }
	$(NODE) tests/smoke/audio-idle.cjs "$(WAV)"

# Mutation testing is opt-in. Keep it separate from lint, test and check.
.PHONY: mutation mutation-js mutation-dry-run

STRYKER = ./node_modules/.bin/stryker run \
	$(if $(MUTATE),--mutate "$(MUTATE)") \
	$(if $(TEST_FILES),--testFiles "$(TEST_FILES)")

mutation: mutation-js ## Run mutation tests on the JavaScript core.

mutation-js: ## Run Stryker. Narrow the run with MUTATE and TEST_FILES paths or globs.
	$(STRYKER)

mutation-dry-run: ## Check the Stryker sandbox and baseline tests before running mutants.
	$(STRYKER) --dryRunOnly --tempDirName .build/stryker-dry-tmp

###########################################################
#                        Linters                          #
###########################################################

.PHONY: check lint lint-js lint-css lint-html lint-python lint-swift lint-windows

check: lint test ## Run the default linters and offline tests on macOS.

lint: lint-js lint-css lint-html lint-python ## Lint sources and tests, including Swift on macOS.
ifeq ($(shell uname -s),Darwin)
lint: lint-swift
endif

lint-js: ## Run Oxlint on the application, scripts and tests.
	$(NPM) run lint:js

lint-css: ## Check the renderer stylesheets with Stylelint.
	$(NPM) run lint:css

lint-html: ## Validate renderer markup and accessibility with HTML Validate.
	$(NPM) run lint:html

lint-python: $(RUFF) ## Run Ruff on Python workers, scripts and tests.
	"$(RUFF)" check src scripts tests

$(RUFF):
	@if [ -x "$(VENV_PYTHON)" ]; then "$(VENV_PYTHON)" -m venv "$(RUFF_ENV)"; \
		else "$(PYTHON)" -m venv "$(RUFF_ENV)"; fi
	"$(RUFF_ENV)/bin/python" -m pip --disable-pip-version-check install "ruff==$(RUFF_VERSION)"

lint-swift: ## Type-check the native capture helper.
	$(NODE) scripts/compile-capture.cjs

lint-windows: ## Run the .NET 9 analyzers on the Windows capture helper.
	$(DOTNET) build native/windows/Capture.csproj --artifacts-path .build/lint-windows -p:AnalysisLevel=9-recommended -warnaserror

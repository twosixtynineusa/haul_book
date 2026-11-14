# Haul Book — docker-first development (house standard).
#
# NOTHING is installed or executed on the host except docker, docker compose,
# make, and git. Every npm / node / eslint / jest invocation runs INSIDE a
# container. No target here may call npm/node/npx on the host.
# (See Tech_Stack.md "Docker-first development".)
#
# Day one:            make setup   (once) → make up → http://localhost:3100
# Before committing:  make ci      (every gate GitHub Actions runs, in Docker)

COMPOSE := docker compose

# Windows, without WSL: GNU make run inside Git Bash (README -> "Windows"). Recipes need
# Git Bash's POSIX shell; from cmd, make.bat in this folder relaunches make in Git Bash.
# This check comes before any $(shell ...): cmd has no printf, and the error message stays
# plain ASCII because cmd's code page garbles anything else. Inside WSL, OS isn't set and
# all of this is skipped: that's plain Linux.
ifeq ($(OS),Windows_NT)
  ifndef MSYSTEM
    $(error This make needs Git Bash. From cmd in this folder, "make" runs make.bat, which starts it in Git Bash for you; from PowerShell, type .\make instead. Or open Git Bash yourself. See README.md, section Windows)
  endif
endif

# No backslash escapes inside $(shell ...) anywhere in this file: GNU make for Windows
# drops the backslash, so printf '\033' prints "033". Hence the escaped \# below, colours
# as literal ESC bytes, and tr [:cntrl:] for stray CRs.
HASH := \#

ifeq ($(OS),Windows_NT)
  # Docker Compose builds through buildx Bake, whose file-access check misreads Windows paths:
  # it asks for "--allow=fs.read=apps\web\Dockerfile" although the Dockerfile is inside the
  # project. This is a Docker build permission, not Windows admin rights. buildx's own
  # switch turns the check off (Compose has no classic builder to fall back to any more).
  export BUILDX_BAKE_ENTITLEMENTS_FS := 0
  # Git Bash rewrites arguments that look like paths (/workspace → C:/Program Files/Git/workspace)
  # before docker sees them. Turn that off for every recipe.
  export MSYS_NO_PATHCONV := 1
  export MSYS2_ARG_CONV_EXCL := *
  # Docker Desktop wants C:/… paths: \ becomes /, and Git Bash's /c/… becomes C:/….
  host_path = $(shell p='$(subst \,/,$(1))'; case "$$p" in (/[A-Za-z]/*|/[A-Za-z]) d=$$(printf '%s' "$$p" | cut -c2 | tr a-z A-Z); p="$$d:$${p$(HASH)/?}" ;; esac; printf '%s' "$$p")
  ABS_PATH_GLOB := /*|[A-Za-z]:*
  # Ownership doesn't apply to Windows folders; Git Bash's own uid (197609…) would only confuse.
  HOST_UID := 1000
  HOST_GID := 1000
else
  host_path = $(1)
  ABS_PATH_GLOB := /*
  HOST_UID := $(shell id -u)
  HOST_GID := $(shell id -g)
endif
export HOST_UID HOST_GID
# The project folder as docker should see it.
ROOT := $(call host_path,$(CURDIR))

# Colours: each value starts with a literal ESC byte (0x1B), which every shell's echo prints
# as-is (no printf, no backslash escapes).
BLUE := [0;34m
GREEN := [0;32m
YELLOW := [0;33m
RED := [0;31m
NC := [0m

# The output folder comes from .env (OUTPUT_DIR). Compose gets it as an absolute
# path, plus your uid/gid so the api hands converted files to you, not root.
-include .env
OUTPUT_DIR ?= ./output
INPUT_DIR ?= ./input
WEB_PORT ?= 3100
API_PORT ?= 3000
DB_PORT ?= 5433
# A .env saved by a Windows editor may have CRLF line endings, and paths with spaces
# may be quoted; compose copes with both, make doesn't. Drop control characters (the
# CR) and the quotes.
no_ctrl = $(shell printf %s '$(1)' | tr -d '[:cntrl:]')
$(foreach v,OUTPUT_DIR INPUT_DIR INPUT_SCAN_SECONDS WEB_PORT API_PORT DB_PORT,\
	$(eval $(v) := $(subst ",,$(call no_ctrl,$($(v))))))
# Absolute path of a folder from .env (relative = this project folder). Done in the
# shell, not with $(abspath), so paths with spaces (C:\Users\Jane Doe\…) survive.
abs_dir = $(shell p='$(call host_path,$(1))'; case "$$p" in ($(ABS_PATH_GLOB)) ;; (*) p="$(ROOT)/$${p$(HASH)./}" ;; esac; printf '%s' "$${p%/}")
export OUTPUT_DIR_ABS := $(call abs_dir,$(OUTPUT_DIR))
export INPUT_DIR_ABS := $(call abs_dir,$(INPUT_DIR))

# node_modules / dist / .next are masked by named volumes so build artifacts
# never touch the host. `make rebuild` re-seeds them from the lockfiles.
DEP_VOLUMES := haul_book_shared_node_modules haul_book_shared_dist \
	haul_book_api_node_modules haul_book_api_dist haul_book_worker_dist \
	haul_book_web_node_modules haul_book_web_next

LOCKFILES := packages/shared/package-lock.json apps/api/package-lock.json apps/web/package-lock.json

.PHONY: help setup seed lock output-dir input-dir up down restart rebuild logs logs-api logs-web logs-worker logs-db \
	migrate migrate-create migrate-deploy generate studio shell-db sql backup restore db-backup db-restore \
	shell-api shell-web test-api test-web test-all ci lint-api lint-web format-api format-web \
	typecheck build-images up-prod clean ps status update update-scheduled schedule-setup schedule-remove

.DEFAULT_GOAL := help

.PHONY: ci-test-api ci-prepare ci-migrations ci-schema
CI_COMPOSE = $(COMPOSE) -f docker-compose.yml -f docker-compose.ci.yml
CI_DATABASE_URL := postgresql://haulbook:haulbook@db:5432/haulbook_ci
## Tests may write only to temporary folders, never to the source checkout.
ci-test-api:
	$(COMPOSE) up -d --wait db
	$(CI_COMPOSE) run --rm --no-deps -e DATABASE_URL_TEST=$(CI_DATABASE_URL) api npm test

## CI provisions its own database and installs locked dependencies on every run.
ci-prepare: output-dir input-dir
	$(COMPOSE) build shared api web
	$(COMPOSE) up -d --wait db

ci-migrations:
	$(COMPOSE) exec -T db dropdb -U haulbook --if-exists --force haulbook_ci
	$(COMPOSE) exec -T db createdb -U haulbook haulbook_ci
	$(COMPOSE) run --rm --no-deps -e DATABASE_URL=$(CI_DATABASE_URL) api npm run migrate:deploy

ci-schema:
	$(COMPOSE) run --rm --no-deps api npx prisma migrate diff \
		--from-url $(CI_DATABASE_URL) --to-schema-datamodel prisma/schema.prisma --exit-code

DEMO_COMPOSE = $(COMPOSE) -f docker-compose.yml -f docker-compose.demo.yml --profile demo
.PHONY: demo-up demo-down

## Isolated, fictional screenshot data. Requires make setup; never seeds the working database.
demo-up:
	$(COMPOSE) up -d --wait db redis shared
	@exists=$$($(COMPOSE) exec -T db psql -U haulbook -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='haulbook_readme_demo'") || exit 1; \
	[ "$$exists" = 1 ] || $(COMPOSE) exec -T db createdb -U haulbook haulbook_readme_demo
	$(DEMO_COMPOSE) run --rm --no-deps api-demo npx prisma migrate deploy
	$(DEMO_COMPOSE) up -d --wait api-demo web-demo
	$(DEMO_COMPOSE) exec -T api-demo node scripts/seed-readme-demo.mjs

demo-down:
	$(DEMO_COMPOSE) stop api-demo web-demo
	$(DEMO_COMPOSE) rm -f api-demo web-demo

help:
	@echo "$(BLUE)Haul Book - make targets$(NC)"
	@echo ""
	@echo "$(GREEN)Development$(NC)"
	@echo "  make setup        - One-time: .env, lockfiles, build images, seed dep volumes (safe to re-run)"
	@echo "  make up           - Start the portal -> http://localhost:$(WEB_PORT)"
	@echo "  make down         - Stop and remove containers (converted files are untouched)"
	@echo "  make restart      - Recreate containers WITHOUT rebuilding (.env-only changes, e.g. OUTPUT_DIR)"
	@echo "  make rebuild      - Rebuild images + re-seed dep volumes (Dockerfile/compose/deps changes)"
	@echo "  make logs         - Tail all logs   (logs-api / logs-worker / logs-web / logs-db)"
	@echo "  make output-dir   - Show where converted files are saved"
	@echo "  make input-dir    - Show the watched input folder (INPUT_DIR) - dropped files auto-convert"
	@echo "  make shell-api    - Shell into the api container (also shell-web)"
	@echo "  make lock         - Regenerate package-lock.json files after editing a package.json"
	@echo ""
	@echo "$(GREEN)Database (Postgres 18 - saved companies and units)$(NC)"
	@echo "  make migrate NAME=x     - Create + apply a Prisma migration after editing schema.prisma"
	@echo "  make migrate-create NAME=x - Create a migration without applying it"
	@echo "  make migrate-deploy    - Apply pending migrations (setup/rebuild do this)"
	@echo "  make generate          - Regenerate the Prisma client"
	@echo "  make studio            - Prisma Studio (http://localhost:5555)"
	@echo "  make shell-db          - psql prompt (host port $(DB_PORT))"
	@echo "  make sql Q=\"select 1\"  - Run one SQL statement (non-interactive)"
	@echo "  make backup             - Save a timestamped database dump in backup/"
	@echo "  make restore [FILE=...] - Restore a dump (asks before replacing the database)"
	@echo "  make db-backup / db-restore - Aliases for backup / restore (F=... also works)"
	@echo ""
	@echo "$(GREEN)Testing & quality$(NC)"
	@echo "  make ci           - Run ALL CI gates locally in Docker (run before you commit)"
	@echo "  make test-all     - api + web test suites"
	@echo "  make lint-api     - eslint (also lint-web)"
	@echo "  make format-api   - auto-format (also format-web)"
	@echo "  make typecheck    - tsc --noEmit across shared/api/web"
	@echo "  make demo-up / demo-down - Fictional README demo at http://localhost:13100"
	@echo ""
	@echo "$(GREEN)Docker$(NC)"
	@echo "  make build-images - Build all images"
	@echo "  make up-prod      - Run the production images locally (make down first)"
	@echo "  make clean        - Remove containers + ALL volumes, incl. the database (converted files are untouched)"
	@echo ""
	@echo "$(GREEN)Automatic updates$(NC)"
	@echo "  make update         - git pull + down/rebuild/up, only if the repo has new commits; else just make up"
	@echo "  make schedule-setup - Run make update daily at $(SCHEDULE_AT), as you (Task Scheduler / cron; no admin)"
	@echo "  make schedule-remove - Remove that daily job (runs are logged to $(UPDATE_LOG))"
	@echo ""

# ============================================================================
# DEVELOPMENT
# ============================================================================

## One-time setup: .env, lockfiles, dev images, dependency volumes (in-container
## npm ci), database migrations. Safe to re-run.
setup:
	@[ -f .env ] || (cp .env.example .env && echo "$(YELLOW)>> Created .env from .env.example - set OUTPUT_DIR to the folder you import into ProMiles from$(NC)")
	@for f in $(LOCKFILES); do [ -f $$f ] || { $(MAKE) lock || exit 1; break; }; done
	$(COMPOSE) up -d --wait db redis
	$(COMPOSE) build shared api worker web
	$(MAKE) seed
	$(MAKE) migrate-deploy
	@$(MAKE) --no-print-directory output-dir
	@$(MAKE) --no-print-directory input-dir
	@echo "$(GREEN)Setup complete - run 'make up', open http://localhost:$(WEB_PORT)$(NC)"

## Seed the dependency volumes strictly from the lockfiles (npm ci), build
## @haulbook/shared, generate the Prisma client. (Internal helper of setup/rebuild.)
seed:
	$(COMPOSE) run --rm --no-deps shared sh -c "npm ci && npm run build"
	$(COMPOSE) run --rm --no-deps api sh -c "npm ci && npx prisma generate"
	$(COMPOSE) run --rm --no-deps web npm ci

## (Re)generate the lockfiles from package.json, in-container, owned by you.
## Run after editing any package.json, then `make rebuild`. Uses a bare node
## container with only the source mounted and every node_modules on a throwaway
## tmpfs, so the root-owned dependency volumes are never touched and nothing but
## the lockfiles reaches the host. Resolution uses npm 11: npm 10's arborist
## crashes ("reading 'edgesOut'") on vitest 4's peer set. The images' npm 10
## only replays the lockfile (`npm ci`), which is unaffected.
## One container for all three: the apps' file: link to packages/shared runs
## shared's `prepare` (tsc), which needs shared's own deps installed first.
LOCK_TMPFS := $(foreach d,packages/shared/node_modules packages/shared/dist apps/api/node_modules apps/web/node_modules,\
	--tmpfs /workspace/$(d):uid=$(HOST_UID),gid=$(HOST_GID),exec)
NPM_LOCK := npx -y npm@11 install --ignore-scripts --no-audit --no-fund
lock:
	docker run --rm --user $(HOST_UID):$(HOST_GID) -e HOME=/tmp -e npm_config_cache=/tmp/.npm \
		-v "$(ROOT)":/workspace $(LOCK_TMPFS) node:22-alpine sh -ec \
		"cd /workspace/packages/shared && $(NPM_LOCK) && cd ../../apps/api && $(NPM_LOCK) && cd ../web && $(NPM_LOCK)"

## Created up front so docker doesn't create it root-owned.
output-dir:
	@mkdir -p "$(OUTPUT_DIR_ABS)"
	@echo "Converted files are saved to: $(GREEN)$(OUTPUT_DIR_ABS)$(NC)  (OUTPUT_DIR in .env)"

## The watched folder + its archive/ and failed/ subfolders, created as you.
input-dir:
	@mkdir -p "$(INPUT_DIR_ABS)/archive" "$(INPUT_DIR_ABS)/failed"
	@echo "Watched input folder:        $(GREEN)$(INPUT_DIR_ABS)$(NC)  (INPUT_DIR in .env; scanned every $(or $(INPUT_SCAN_SECONDS),30)s)"

up: output-dir input-dir
	$(COMPOSE) up -d
	@echo "$(GREEN)Portal starting$(NC) - web http://localhost:$(WEB_PORT) | api http://localhost:$(API_PORT)/api/health"
	@echo "Watch it come up: make ps / make logs"

down:
	$(COMPOSE) --profile full down

## Recreate containers from EXISTING images (picks up .env changes only).
restart: down up

## Rebuild images without cache, re-seed dependency volumes from the lockfiles.
## Use after Dockerfile / compose / package.json changes.
rebuild: output-dir input-dir
	$(COMPOSE) --profile full down
	$(COMPOSE) build --no-cache shared api worker web
	docker volume rm -f $(DEP_VOLUMES)
	$(COMPOSE) up -d --wait db
	$(MAKE) seed
	$(MAKE) migrate-deploy
	$(COMPOSE) up -d

logs:
	$(COMPOSE) logs -f --tail=100
logs-api:
	$(COMPOSE) logs -f api
logs-web:
	$(COMPOSE) logs -f web
logs-worker:
	$(COMPOSE) logs -f worker
logs-db:
	$(COMPOSE) logs -f db

shell-api:
	$(COMPOSE) exec api sh
shell-web:
	$(COMPOSE) exec web sh

# ============================================================================
# DATABASE (Postgres 18 via Prisma — apps/api/prisma/schema.prisma)
# ============================================================================

## After editing schema.prisma: make migrate NAME=add_something
migrate:
	@[ -n "$(NAME)" ] || { echo "Usage: make migrate NAME=short_description"; exit 1; }
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --no-deps api npx prisma migrate dev --name $(NAME)

migrate-create:
	@[ -n "$(NAME)" ] || { echo "Usage: make migrate-create NAME=short_description"; exit 1; }
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --no-deps api npx prisma migrate dev --create-only --name $(NAME)

migrate-deploy:
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --no-deps api npx prisma migrate deploy

generate:
	$(COMPOSE) run --rm --no-deps api npx prisma generate

studio:
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --no-deps -p 5555:5555 api npx prisma studio --port 5555 --browser none

## The Postgres database and role (compose's POSTGRES_USER / POSTGRES_DB). Override only
## to reach an older volume, e.g. one from before the rename (CHANGELOG 2026-11-07).
DB ?= haulbook
DB_USER ?= $(DB)
BACKUP_DIR ?= $(ROOT)/backup

shell-db:
	$(COMPOSE) up -d --wait db
	$(COMPOSE) exec db psql -U "$(DB_USER)" -d "$(DB)"

sql:
	@test -n "$(Q)" || { echo "Usage: make sql Q=\"select ...\""; exit 1; }
	@$(COMPOSE) exec -T db psql -v ON_ERROR_STOP=1 -U "$(DB_USER)" -d "$(DB)" -c "$(Q)"

## Portable SQL snapshot, including stored CSVs and Prisma migration history.
## mktemp avoids collisions; publish only complete dumps. Host redirection keeps ownership local.
backup db-backup:
	@$(COMPOSE) up -d --wait db >/dev/null || { echo "$(RED)The database isn't running. Is Docker up?$(NC)"; exit 1; }
	@umask 077; mkdir -p "$(BACKUP_DIR)" || exit 1; \
	tmp=$$(mktemp "$(BACKUP_DIR)/backup-$$(date +%Y%m%d-%H%M%S)-XXXXXX.sql.partial") || exit 1; \
	f=$${tmp%.partial}; \
	trap 'rm -f "$$tmp"' 0; trap 'exit 1' HUP INT TERM; \
	if $(COMPOSE) exec -T db pg_dump --no-owner --no-privileges -U "$(DB_USER)" "$(DB)" > "$$tmp"; then \
		[ ! -e "$$f" ] && mv "$$tmp" "$$f" || exit 1; \
		echo "$(GREEN)Database backed up to $$f$(NC)"; \
	else echo "$(RED)Backup failed; no completed backup written.$(NC)"; exit 1; fi

## One SQL file in backup/ is selected automatically; several files require an explicit choice.
## Stop writers first. DROP + SQL replay share one transaction, so SQL errors roll back both.
## FILE= is preferred; F= remains compatible. CONFIRM=1 is for unattended restores.
restore db-restore:
	@f="$(or $(FILE),$(F))"; \
	if [ -z "$$f" ]; then \
		n=0; only=; \
		for candidate in "$(BACKUP_DIR)/"*.sql; do \
			[ -f "$$candidate" ] || continue; n=$$((n+1)); only=$$candidate; \
			echo "  $$candidate"; \
		done; \
		case $$n in \
			0) echo "No SQL backups found in $(BACKUP_DIR). Copy a backup there or use FILE=path."; exit 1 ;; \
			1) f=$$only ;; \
			*) printf '%s' 'Backup file path to restore: '; IFS= read -r f || exit 1 ;; \
		esac; \
	fi; \
	[ -s "$$f" ] || { echo "$(RED)Backup missing or empty: $$f$(NC)"; exit 1; }; \
	head -n 8 "$$f" | grep -q '^-- PostgreSQL database dump' || { \
		echo "$(RED)Not a PostgreSQL SQL backup: $$f$(NC)"; exit 1; }; \
	echo "Restore $$f into database $(DB). This REPLACES its current contents."; \
	if [ "$(CONFIRM)" != 1 ]; then \
		printf '%s' 'Type yes to continue: '; IFS= read -r answer || exit 1; \
		[ "$$answer" = yes ] || { echo 'Restore cancelled.'; exit 1; }; \
	fi; \
	$(COMPOSE) up -d --wait db >/dev/null || exit 1; \
	$(COMPOSE) --profile full stop api worker web api-prod worker-prod web-prod || exit 1; \
	if $(COMPOSE) exec -T db psql -X -q --single-transaction -v ON_ERROR_STOP=1 \
		-U "$(DB_USER)" -d "$(DB)" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;" -f - < "$$f"; then \
		echo "$(GREEN)Database restored from $$f$(NC)"; \
		echo 'Portal stopped. Run make migrate-deploy, then make up (or make up-prod).'; \
	else echo "$(RED)Restore failed; the database changes were rolled back. Portal remains stopped.$(NC)"; exit 1; fi

# ============================================================================
# TESTING & CODE QUALITY
# ============================================================================

test-api:
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --no-deps api npm test
test-web:
	$(COMPOSE) run --rm --no-deps web npm test
test-all: test-api test-web

lint-api:
	$(COMPOSE) run --rm --no-deps api npm run lint
lint-web:
	$(COMPOSE) run --rm --no-deps web npm run lint
format-api:
	$(COMPOSE) run --rm --no-deps api npm run format
format-web:
	$(COMPOSE) run --rm --no-deps web npm run format
typecheck:
	$(COMPOSE) run --rm --no-deps shared npm run build
	$(COMPOSE) run --rm --no-deps api npm run typecheck
	$(COMPOSE) run --rm --no-deps web npm run typecheck

## GitHub Actions invokes this target directly: one gate definition, all in Docker.
## Works from a fresh checkout: build dev images, install locked deps, apply fresh migrations.
## Runs every gate even if earlier ones fail, then prints a pass/fail summary.
## Note: "web build" writes .next — stop a running dev stack first (`make down`).
ci: ci-prepare
	@echo "$(BLUE)============================================================$(NC)"; \
	echo "$(BLUE)  Haul Book - local CI (mirrors GitHub Actions)$(NC)"; \
	echo "$(BLUE)============================================================$(NC)"; \
	PASS=0; FAIL=0; TOTAL=16; RESULTS=$$(mktemp); FIXES=$$(mktemp); \
	run_step() { \
		N=$$1; NAME=$$2; shift 2; \
		echo "$(YELLOW)[$$N/$$TOTAL] $$NAME$(NC)"; \
		eval "$$@" 2>&1; RC=$$?; \
		if [ "$$RC" -eq 0 ]; then echo "  $(GREEN)PASS$(NC)  $$NAME" >> "$$RESULTS"; PASS=$$((PASS+1)); \
		else echo "  $(RED)FAIL$(NC)  $$NAME" >> "$$RESULTS"; echo "  $$NAME" >> "$$FIXES"; FAIL=$$((FAIL+1)); fi; \
	}; \
	run_step  1 "shared npm ci"     "$(COMPOSE) run --rm --no-deps shared npm ci --no-audit --no-fund"; \
	run_step  2 "shared build"      "$(COMPOSE) run --rm --no-deps shared npm run build"; \
	run_step  3 "api npm ci"        "$(COMPOSE) run --rm --no-deps api npm ci --no-audit --no-fund"; \
	run_step  4 "web npm ci"        "$(COMPOSE) run --rm --no-deps web npm ci --no-audit --no-fund"; \
	run_step  5 "fresh migrations"  "$(MAKE) --no-print-directory ci-migrations"; \
	run_step  6 "migration drift"   "$(MAKE) --no-print-directory ci-schema"; \
	run_step  7 "api eslint"        "$(COMPOSE) run --rm --no-deps api npm run lint"; \
	run_step  8 "api prettier"      "$(COMPOSE) run --rm --no-deps api npm run format:check"; \
	run_step  9 "api typecheck"     "$(COMPOSE) run --rm --no-deps api npm run typecheck"; \
	run_step 10 "api tests (read-only source)" "$(MAKE) --no-print-directory ci-test-api"; \
	run_step 11 "api build"         "$(COMPOSE) run --rm --no-deps api npm run build"; \
	run_step 12 "web eslint"        "$(COMPOSE) run --rm --no-deps web npm run lint"; \
	run_step 13 "web prettier"      "$(COMPOSE) run --rm --no-deps web npm run format:check"; \
	run_step 14 "web typecheck"     "$(COMPOSE) run --rm --no-deps web npm run typecheck"; \
	run_step 15 "web tests"         "$(COMPOSE) run --rm --no-deps web npm test"; \
	run_step 16 "web build"         "$(COMPOSE) run --rm --no-deps web npm run build"; \
	echo ""; \
	echo "$(BLUE)============================================================$(NC)"; \
	echo "$(BLUE)  Summary: $$PASS/$$TOTAL passed, $$FAIL failed$(NC)"; \
	echo "$(BLUE)============================================================$(NC)"; \
	cat "$$RESULTS"; \
	echo ""; \
	if [ "$$FAIL" -gt 0 ]; then \
		echo "$(RED)$$FAIL gate(s) FAILED - fix before committing:$(NC)"; \
		cat "$$FIXES"; \
		echo ""; \
		echo "$(YELLOW)Common fixes:$(NC)"; \
		echo "  eslint / prettier  ->  make format-api  /  make format-web"; \
		echo ""; \
		rm -f "$$RESULTS" "$$FIXES"; \
		exit 1; \
	else \
		echo "$(GREEN)OK - all $$TOTAL gates passed, safe to commit & push.$(NC)"; \
		echo ""; \
		rm -f "$$RESULTS" "$$FIXES"; \
	fi

# ============================================================================
# DOCKER & UTILITY
# ============================================================================

build-images:
	$(COMPOSE) build shared api worker web

up-prod: output-dir input-dir
	$(COMPOSE) --profile full build api-prod worker-prod web-prod
	$(COMPOSE) up -d --wait db redis
	$(COMPOSE) --profile full run --rm --no-deps api-prod npx prisma migrate deploy
	$(COMPOSE) --profile full up -d api-prod worker-prod web-prod

ps status:
	$(COMPOSE) --profile full ps

# ============================================================================
# AUTOMATIC UPDATES (pull + rebuild only when the repository has new commits)
# ============================================================================

## The daily job's name (Task Scheduler) and time (24 h, local time).
TASK_NAME := Haul Book update
SCHEDULE_AT := 03:00
## Scheduled runs append here (git-ignored *.log), trimmed to the last LOG_LINES lines.
UPDATE_LOG := update.log
LOG_LINES := 5000
## Tags this folder's cron line, so setup replaces it and remove finds it.
CRON_TAG := haul-book-update:$(CURDIR)
## WSL (Ubuntu under Windows) schedules through Windows' Task Scheduler: cron there only runs
## while WSL is open.
IS_WSL := $(shell grep -qi microsoft /proc/version 2>/dev/null && echo 1)

## Fetch; when the branch's remote has new commits, pull them (fast-forward only), then
## make down + rebuild + up. With no new commits nothing is pulled or rebuilt: it only
## makes sure the portal is up. Never pulls over uncommitted changes or local commits.
## Never prompts (a scheduled run has nobody to answer). DRY_RUN=1 shows what it would do.
update:
	@export GIT_TERMINAL_PROMPT=0; \
	[ -n "$$GIT_SSH_COMMAND" ] || export GIT_SSH_COMMAND="ssh -o BatchMode=yes"; \
	run() { if [ -n "$(DRY_RUN)" ]; then echo "(dry run) $$*"; else "$$@"; fi; }; \
	ensure_up() { run $(MAKE) --no-print-directory up; }; \
	echo "$(BLUE)== Haul Book update - $$(date '+%Y-%m-%d %H:%M:%S') ==$(NC)"; \
	upstream=$$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null) || { \
		echo "$(RED)This branch tracks no remote branch, so there is nothing to pull.$(NC)"; \
		ensure_up; exit 1; }; \
	if ! git fetch --quiet; then \
		echo "$(RED)git fetch failed (offline, or an SSH key that needs a passphrase?). Keeping the current version.$(NC)"; \
		ensure_up; exit 1; fi; \
	behind=$$(git rev-list --count 'HEAD..@{u}'); \
	if [ "$$behind" -eq 0 ]; then \
		echo "$(GREEN)Up to date with $$upstream - nothing to pull or rebuild.$(NC)"; \
		ensure_up; exit $$?; fi; \
	echo "$(YELLOW)$$behind new commit(s) on $$upstream:$(NC)"; \
	git log --oneline 'HEAD..@{u}'; \
	if [ -n "$$(git status --porcelain --untracked-files=no)" ]; then \
		echo "$(RED)This folder has uncommitted changes, so nothing was pulled. Commit or discard them, then run make update.$(NC)"; \
		ensure_up; exit 1; fi; \
	if ! git merge-base --is-ancestor HEAD '@{u}'; then \
		echo "$(RED)This branch has commits that $$upstream doesn't, so it can't just fast-forward. Merge by hand, then run make update.$(NC)"; \
		ensure_up; exit 1; fi; \
	run git pull --ff-only --quiet && \
	run $(MAKE) --no-print-directory down && \
	run $(MAKE) --no-print-directory rebuild && \
	run $(MAKE) --no-print-directory up && \
	{ [ -n "$(DRY_RUN)" ] || echo "$(GREEN)Updated to $$(git log -1 --format='%h %s') and rebuilt.$(NC)"; }

## What the daily job runs: make update, appended to update.log without colours.
update-scheduled:
	@{ $(MAKE) --no-print-directory update BLUE= GREEN= YELLOW= RED= NC=; rc=$$?; \
		echo "== exit $$rc =="; echo ""; } >> "$(UPDATE_LOG)" 2>&1; \
	tail -n $(LOG_LINES) "$(UPDATE_LOG)" > "$(UPDATE_LOG).tmp" && mv "$(UPDATE_LOG).tmp" "$(UPDATE_LOG)"; \
	exit $$rc

## Runs make update-scheduled every day at SCHEDULE_AT as you: no admin rights needed.
## Windows (Git Bash): a Task Scheduler task that runs make.bat while you're logged on.
## WSL: the same task, running make inside this WSL distro. Linux/macOS: a crontab line.
## Re-running replaces it. DRY_RUN=1 prints it instead.
schedule-setup:
	@run() { if [ -n "$(DRY_RUN)" ]; then echo "(dry run) $$*"; else "$$@"; fi; }; \
	if [ "$(OS)" = "Windows_NT" ]; then \
		bat=$$(cygpath -w "$(CURDIR)/make.bat") && \
		run schtasks /Create /F /SC DAILY /ST $(SCHEDULE_AT) /TN "$(TASK_NAME)" \
			/TR "\"$$bat\" update-scheduled" || exit 1; \
		echo "$(GREEN)Task Scheduler: \"$(TASK_NAME)\" runs make update daily at $(SCHEDULE_AT) while you're logged on.$(NC)"; \
	elif [ -n "$(IS_WSL)" ]; then \
		[ -n "$$WSL_DISTRO_NAME" ] || { echo "$(RED)WSL_DISTRO_NAME isn't set; run this from a WSL terminal.$(NC)"; exit 1; }; \
		run schtasks.exe /Create /F /SC DAILY /ST $(SCHEDULE_AT) /TN "$(TASK_NAME)" \
			/TR "wsl.exe -d $$WSL_DISTRO_NAME --cd \"$(CURDIR)\" make update-scheduled" || exit 1; \
		echo "$(GREEN)Task Scheduler: \"$(TASK_NAME)\" runs make update in WSL ($$WSL_DISTRO_NAME) daily at $(SCHEDULE_AT) while you're logged on.$(NC)"; \
	else \
		command -v crontab >/dev/null || { echo "$(RED)crontab isn't installed, so nothing was scheduled.$(NC)"; exit 1; }; \
		h=$$(echo "$(SCHEDULE_AT)" | cut -d: -f1); m=$$(echo "$(SCHEDULE_AT)" | cut -d: -f2); \
		line="$$m $$h * * * cd '$(CURDIR)' && export PATH='$$PATH' && $(MAKE) update-scheduled $(HASH) $(CRON_TAG)"; \
		if [ -n "$(DRY_RUN)" ]; then echo "(dry run) crontab line: $$line"; \
		else { crontab -l 2>/dev/null | grep -vF "$(CRON_TAG)"; echo "$$line"; } | crontab - || exit 1; fi; \
		echo "$(GREEN)cron: make update runs daily at $(SCHEDULE_AT) (crontab -l to see it).$(NC)"; \
	fi; \
	echo "Each run is logged to $(CURDIR)/$(UPDATE_LOG). Remove it with: make schedule-remove"

## Removes what schedule-setup created.
schedule-remove:
	@if [ "$(OS)" = "Windows_NT" ]; then schtasks /Delete /F /TN "$(TASK_NAME)"; \
	elif [ -n "$(IS_WSL)" ]; then schtasks.exe /Delete /F /TN "$(TASK_NAME)"; \
	else { crontab -l 2>/dev/null | grep -vF "$(CRON_TAG)"; } | crontab - && \
		echo "$(GREEN)Removed the cron line.$(NC)"; fi

clean:
	@echo "$(YELLOW)WARNING: Removes all containers AND volumes - including the DATABASE (saved companies/units).$(NC)"
	@echo "$(YELLOW)   Converted files in $(OUTPUT_DIR_ABS) are kept. Back up first: make db-backup$(NC)"
	@read -r -p "Are you sure? [y/N] " REPLY; \
	if [ "$$REPLY" = "y" ] || [ "$$REPLY" = "Y" ]; then \
		$(COMPOSE) --profile full down -v; \
		echo "$(GREEN)Cleaned.$(NC)"; \
	else echo "$(BLUE)Cancelled.$(NC)"; fi

# `make pre-pr` is the one check before a pull request (DiluxOne/.github#479): it runs what the pull
# request's CI runs (.github/workflows/ci.yml), one after the other, stopping at the first failure. It needs
# nothing started before it: the end-to-end suite starts its own controller, scene and fakes (e2e/stack.ts).
# What it covers is listed in .github/review-policy.yml (`pre-pr`). The organisation's part (the security
# gate) comes from dx.mk, included at the end; this repository's own checks are `pre-pr-own`.
#
# Like the pull request (#568), it runs only the tests of what the change touches and the smoke set
# (scripts/test-select.mjs over test-map.json), every suite when a path is not in the map: the change is the
# diff from the merge base with origin/main, with the working tree's uncommitted and untracked files. Then the
# coverage of the lines the change adds or modifies, by the tests that ran, at coverage.config.json's targets.
# The whole regression and the total's coverage run on every push to main (ci.yml), or here with `npm run coverage`.

.PHONY: pre-pr pre-pr-own deps

SELECTION := .test-selection/selection.json

pre-pr: pre-pr-own

pre-pr-own: deps
	@git rev-parse --verify -q origin/main >/dev/null || { echo "make pre-pr: no origin/main to find the change's base (git fetch origin main)" >&2; exit 1; }
	rm -rf coverage
	node scripts/test-select.mjs --merge-base origin/main --worktree --out $(SELECTION)
	NODE_V8_COVERAGE=coverage/raw/node node scripts/run-selected.mjs --suite unit $(SELECTION)
	COVERAGE=1 NODE_V8_COVERAGE=coverage/raw/node node scripts/run-selected.mjs --suite e2e $(SELECTION)
	node scripts/coverage-report.mjs --scope changed --selection $(SELECTION)

# PipeWire's client library the render tests load (scripts/audio-lib.sh: ci.yml's package, installed where it can be
# without a password, else it stops here naming the command), the packages of package-lock.json (installed again only
# when they differ, with no install script but better-sqlite3's, which fetches its prebuilt binary) and Playwright's
# Chromium.
deps:
	bash scripts/audio-lib.sh
	npm ls --all >/dev/null 2>&1 || { npm ci --ignore-scripts --no-audit --no-fund && npm rebuild better-sqlite3; }
	npx playwright install chromium

include dx.mk

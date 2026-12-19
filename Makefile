# `make pre-pr` is the one check before a pull request (DiluxOne/.github#479): it runs what the pull
# request's CI runs (.github/workflows/ci.yml), one after the other, stopping at the first failure. It needs
# nothing started before it: the end-to-end suite starts its own controller, scene and fakes (e2e/stack.ts).
# What it covers is listed in .github/review-policy.yml (`pre-pr`). The organisation's part (the security
# gate) comes from dx.mk, included at the end; this repository's own checks are `pre-pr-own`.

.PHONY: pre-pr pre-pr-own deps

pre-pr: pre-pr-own

pre-pr-own: deps
	npm run coverage

# PipeWire's client library the render tests load (scripts/audio-lib.sh: ci.yml's package, installed where it can be
# without a password, else it stops here naming the command), the packages of package-lock.json (installed again only
# when they differ, with no install script but better-sqlite3's, which fetches its prebuilt binary) and Playwright's
# Chromium.
deps:
	bash scripts/audio-lib.sh
	npm ls --all >/dev/null 2>&1 || { npm ci --ignore-scripts --no-audit --no-fund && npm rebuild better-sqlite3; }
	npx playwright install chromium

include dx.mk

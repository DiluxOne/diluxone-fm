# `make pre-pr` is the one check before a pull request (DiluxOne/.github#479): it runs what the pull
# request's CI runs (.github/workflows/ci.yml), one after the other, stopping at the first failure. It needs
# nothing started before it: the end-to-end suite starts its own controller, scene and fakes (e2e/stack.ts).
# What it covers is listed in .github/review-policy.yml (`pre-pr`).

.PHONY: pre-pr deps

pre-pr: deps
	npm run coverage

# The packages of package-lock.json (installed again only when they differ, with no install script but
# better-sqlite3's, which fetches its prebuilt binary) and Playwright's Chromium.
deps:
	npm ls --all >/dev/null 2>&1 || { npm ci --ignore-scripts --no-audit --no-fund && npm rebuild better-sqlite3; }
	npx playwright install chromium

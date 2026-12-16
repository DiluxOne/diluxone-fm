# Managed by DiluxOne/.github (scripts/sync-repos.py pre-pr, #479): the security gate
# (#956), then its kind's pack (kinds/<kind>/pack.yml `pre-pr-make`), when it has
# a kind. Do not edit it here, it is rewritten.
# `make pre-pr` is the one check before a pull request. This repository's
# Makefile includes it, and adds its own checks as prerequisites:
#   pre-pr: my-check
DX_TOOLS ?= $(shell d=$$(git rev-parse --absolute-git-dir 2>/dev/null || echo "$${TMPDIR:-/tmp}/dx-pre-pr"); echo "$$d/dx-tools")
export DX_TOOLS
.PHONY: pre-pr
define DX_PRE_PR
dx_central=$${DX_CENTRAL:-.dx-central}
test -f "$$dx_central/scripts/security-gate.py" || { echo "pre-pr: DX_CENTRAL ($$dx_central) is not a checkout of DiluxOne/.github" >&2; exit 1; }
python3 "$$dx_central/scripts/security-gate.py" install
python3 "$$dx_central/scripts/security-gate.py" run --json "$$(git rev-parse --git-dir)/dx-review/security-gate.json"
endef
export DX_PRE_PR
pre-pr:
	@bash -euo pipefail -c "$$DX_PRE_PR"

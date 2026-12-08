#!/usr/bin/env bash
# Keep the dual-adapter portfolio synchronized with the two blind single-adapter scorers.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night";f="$n/fresh-v2"
export OPENBLAS_NUM_THREADS=1
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:45:00 UTC' +%s) )); do
    if [[ -s "$n/portfolio-dual/decision.json" ]]; then
        timeout 1200 "$root/.venv/bin/python" "$code/portfolio.py" "$data" "$f/portfolio-dual" --encoder replay-only --dual --fresh "$f" --decision "$n/portfolio-dual/decision.json"
    fi
    sleep 120
done

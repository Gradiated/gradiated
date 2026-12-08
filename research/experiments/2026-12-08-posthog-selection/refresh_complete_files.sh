#!/usr/bin/env bash
# Keep full-file embeddings and locked long-tail selections current as new blind inventories arrive.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
fresh="$night/fresh-v2"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
exec 8>"$night/dense-refresh-service.lock"
flock -n 8 || exit 0
last=0
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00Z' +%s) )); do
    count=$(find "$fresh/inputs" -name '*.json.gz' | wc -l)
    if [[ "$count" != "$last" ]]; then
        if ( flock -x 9; timeout 3600 bash "$code/collect_fresh_dense.sh" ) 9>"$night/dense-refresh.lock" &&
           timeout 2400 bash "$code/collect_query_fresh.sh" replay-only &&
           timeout 2400 bash "$code/collect_query_fresh.sh" initialized; then last=$count; fi
    fi
    if [[ -d "$fresh/mix-coverage-cpu" ]]; then
        for kind in replay-only initialized; do
            if [[ -s "$night/portfolio-$kind/decision.json" ]]; then
                timeout 1200 "$py" "$code/portfolio.py" "$data" "$fresh/portfolio-$kind" --encoder "$kind" --fresh "$fresh" --decision "$night/portfolio-$kind/decision.json" || true
            fi
        done
    fi
    sleep 180
done

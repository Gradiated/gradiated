#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
family=${1:?replay-only or initialized}
[[ "$family" = replay-only || "$family" = initialized ]]
end=$((SECONDS+8100))
until [[ -s "$night/query-eval-$family/metrics.json" && -d "$night/bag-coverage/retro" ]] && [[ $(find "$night/bag-coverage/retro" -name '*.json' | wc -l) = 66 ]]; do
    if (( SECONDS > end )); then exit 1; fi
    sleep 25
done
for mode in single choice; do
    opts=()
    if [[ "$mode" = single ]]; then opts=(--cpu-only); fi
    "$py" "$code/rank_mixture.py" "$data" "$night/mix-encoder-$family-$mode" --encoder "$family" --coverage "${opts[@]}"
done

#!/usr/bin/env bash
# Produce per-file scores with the same held-out branches used during candidate selection.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
family="${1:?pass symbol, profile, coverage, or line}"
case "$family" in
    symbol) features="$night/symbol-graph";;
    profile) features="$night/profile-features";;
    coverage|line) features="$night/$family-features";;
    *) exit 2;;
esac
folder="$night/bag-$family"
end=$((SECONDS+10800))
while [[ ! -s "$folder/metrics.json" ]] && (( SECONDS < end )); do sleep 30; done
[[ -s "$folder/metrics.json" ]]
export OPENBLAS_NUM_THREADS=1
for stage in train dev retro; do
    case "$stage" in
      train) source="$night/mining"; oof=(--oof-cases "$source/cases.json");;
      dev) source="$data/resume/qwen-ft/dev"; oof=();;
      retro) source="$data/resume/allfiles"; oof=();;
    esac
    "$py" "$code/score_graph_bag.py" "$source/inputs" "$night/dependencies" "$folder" "$folder/$stage" --lexical-cache "$night/portable/cache" --advanced "$features" "${oof[@]}"
done

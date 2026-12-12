#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
for src in "$night/mining" "$data/resume/qwen-ft/dev" "$data/resume/allfiles"; do
    timeout 5400 "$py" "$code/runtime_reach.py" "$root/ph-full" "$src" "$night/coverage-final/coverage" "$night/reach-features" --snapshots "$night/coverage-final/snapshots.json"
done
timeout 5400 "$py" "$code/graph_bagging.py" "$data" "$night/bag-reach" --advanced "$night/reach-features"

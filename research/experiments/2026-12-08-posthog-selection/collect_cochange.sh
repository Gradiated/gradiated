#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=2 OMP_NUM_THREADS=2
until [[ -s "$n/cochange/frame.json" ]]; do sleep 15; done
for scope in temporal full; do
    if [[ "$scope" == temporal ]]; then d="$n/temporal";cutoff=2026-09;else d="$data";cutoff=2026-10;fi
    out="$d/night/cochange-features"
    "$py" "$code/cochange_features.py" "$d" "$n/cochange/history.jsonl.gz" "$out" --through "$cutoff"
    "$py" "$code/graph_bagging.py" "$d" "$d/night/bag-cochange" --advanced "$out"
done

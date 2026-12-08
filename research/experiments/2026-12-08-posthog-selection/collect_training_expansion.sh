#!/usr/bin/env bash
# Admit only earlier training outcomes and fit a distinct model at this checkpoint.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
stage="${1:?checkpoint name required}"
[[ "$stage" =~ ^[a-z0-9-]+$ ]]
dir="$night/training-expansion/$stage"
mkdir -p "$dir/raw"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/train-extra/replays; find . -maxdepth 1 \( -name "*.result.json" -o -name "*.inventory.json" \) -print0 | tar --null -T - -czf -' | tar xzf - -C "$dir/raw"
python3 "$code/expanded_replay_training.py" "$root/ph-full" "$data" "$dir/raw" "$dir"
if [[ ! -s "$dir/cases.json" ]]; then exit 0; fi
export OPENBLAS_NUM_THREADS=1
"$py" - "$code" "$dir" "$night" <<'PY'
import os, json, pathlib, sys
from concurrent.futures import ProcessPoolExecutor
code, dataset, night=map(pathlib.Path,sys.argv[1:])
sys.path.insert(0,str(code))
from portable import cache_one
cases=json.loads((dataset/"cases.json").read_text())
with ProcessPoolExecutor(4) as executor:
    list(executor.map(cache_one,[(dataset/"inputs"/(r["sha"]+".json.gz"),night/"portable/cache"/(r["sha"]+".npz")) for r in cases]))
PY
"$py" "$code/dependency.py" "$root/ph-full" "$dir" "$night/dependencies"
timeout 5400 "$py" "$code/graph_bagging.py" "$dir/combined" "$dir/bag"

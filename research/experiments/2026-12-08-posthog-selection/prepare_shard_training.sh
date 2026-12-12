#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel;data="$root/data";n="$data/night";w="$n/weak-shards";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
timeout 2000 "$py" "$code/shard_training_frame.py" "$root/ph-full" "$data" "$w" > "$n/weak-shards-frame.log" 2>&1
timeout 1800 "$py" "$code/compact_inputs.py" "$root/ph-full" "$w/cases.json" "$w/inventories.jsonl" "$w/inputs" > "$n/weak-shards-input.log" 2>&1
timeout 1800 "$py" "$code/cached_dependency.py" "$root/ph-full" "$w" "$w/dependencies" "$w/imports.sqlite" > "$n/weak-shards-dep.log" 2>&1
"$py" - "$code" "$w" <<'PY'
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import sys
code,w=map(Path,sys.argv[1:]);sys.path.insert(0,str(code));from portable import cache_one
dest=w/"lexical";dest.mkdir(exist_ok=True)
with ProcessPoolExecutor(4) as pool:
    list(pool.map(cache_one,[(p,dest/(p.name.split(".")[0]+".npz")) for p in (w/"inputs").glob("*.json.gz")]))
PY

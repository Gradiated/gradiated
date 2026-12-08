#!/usr/bin/env bash
# Collect inventories and score frozen methods. No replay outcomes are synchronized.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
data="$night/fresh-v2"
py="$root/.venv/bin/python"
mkdir -p "$data/raw"
exec 9>"$data/collector.lock"
flock -n 9 || exit 0
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; find . -maxdepth 2 -name "*.inventory.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$data/raw"
state_files=("$night/fixup-states.jsonl" "$night/fresh-states.jsonl")
if [[ -f "$night/fresh-rollup.jsonl" ]]; then state_files+=("$night/fresh-rollup.jsonl"); fi
if [[ -f "$night/forward-reserve.jsonl" ]]; then state_files+=("$night/forward-reserve.jsonl"); fi
python3 "$code/prepare_blind.py" "$root/ph-full" "$data/raw" "$data" --states "${state_files[@]}"
if [[ -d "$data/inputs" ]]; then
    python3 "$code/reuse_blind.py" "$night/fresh-blind" "$data"
    OPENBLAS_NUM_THREADS=1 "$py" "$code/dependency.py" "$root/ph-full" "$data" "$data/dependencies" --cases blind-cases.json
    "$py" "$code/score_tree.py" "$data/inputs" "$data/dependencies" "$code/dependency_tree.txt" "$data/dependency_tree"
    python3 "$code/astra_baseline.py" "$data/inputs" "$data/astra" --workers 4
    python3 "$code/astra_baseline.py" "$data/inputs" "$data/astra-code" --refine-from "$data/astra" --workers 4
    tar cf - -C "$data" inputs | tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; mkdir -p blind-v2; tar xf - -C blind-v2'
fi

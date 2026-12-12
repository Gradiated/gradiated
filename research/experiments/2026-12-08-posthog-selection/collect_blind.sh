#!/usr/bin/env bash
# Collect inventories and score frozen methods. No replay outcomes are synchronized.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
night="$root/data/night"
data="$night/fresh-v2"
export OPENBLAS_NUM_THREADS=1
py="$root/.venv/bin/python"
mkdir -p "$data/raw"
exec 9>"$data/collector.lock"
flock -n 9 || exit 0
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; find . -maxdepth 2 -name "*.inventory.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$data/raw"
state_files=("$night/fixup-states.jsonl" "$night/fresh-states.jsonl")
if [[ -f "$night/fresh-rollup.jsonl" ]]; then state_files+=("$night/fresh-rollup.jsonl"); fi
if [[ -f "$night/forward-reserve.jsonl" ]]; then state_files+=("$night/forward-reserve.jsonl"); fi
if [[ -f "$night/random-recent.jsonl" ]]; then state_files+=("$night/random-recent.jsonl"); fi
if [[ -f "$night/october-replication.jsonl" ]]; then state_files+=("$night/october-replication.jsonl"); fi
if [[ -f "$night/repair-parents.jsonl" ]]; then state_files+=("$night/repair-parents.jsonl"); fi
if [[ -f "$night/october-check-states.jsonl" ]]; then state_files+=("$night/october-check-states.jsonl"); fi
if [[ -f "$night/repair-followon-parents.jsonl" ]]; then state_files+=("$night/repair-followon-parents.jsonl"); fi
if [[ -f "$night/frontend-repair-parents.jsonl" ]]; then state_files+=("$night/frontend-repair-parents.jsonl"); fi
python3 "$code/prepare_blind.py" "$root/ph-full" "$data/raw" "$data" --states "${state_files[@]}"
if [[ -d "$data/inputs" ]]; then
    python3 "$code/reuse_blind.py" "$night/fresh-blind" "$data"
    OPENBLAS_NUM_THREADS=1 "$py" "$code/dependency.py" "$root/ph-full" "$data" "$data/dependencies" --cases blind-cases.json --traces "$data/traces"
    "$py" "$code/score_tree.py" "$data/inputs" "$data/dependencies" "$code/dependency_tree.txt" "$data/dependency_tree"
    "$py" "$code/score_graph_bag.py" "$data/inputs" "$data/dependencies" "$night/graph-bag" "$data/graph-bag" --lexical-cache "$data/lexical"
    "$py" "$code/astra_graph.py" "$data/inputs" "$data/dependencies" "$data/astra-code" "$data/astra-graph-fusion" --fuse-only
    tar cf - -C "$data" inputs | tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; mkdir -p blind-v2; tar xf - -C blind-v2'
fi

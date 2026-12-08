#!/usr/bin/env bash
# Extract and score candidate input features independently of every fresh replay outcome.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
fresh="$night/fresh-v2"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
exec 8>"$fresh/advanced.lock"
flock -n 8 || exit 0
# Collect a consistent case list for this pass; later passes add newly arrived inventories.
name=advanced-blind-cases.json
cp "$fresh/blind-cases.json" "$fresh/$name"
"$py" "$code/symbol_graph.py" "$root/ph-full" "$fresh" "$fresh/symbol-features" "$night/symbol-cache.sqlite" --cases "$name"
"$py" "$code/retrieve_history.py" "$data" "$fresh/retrieved" --fresh "$fresh/$name"
"$py" "$code/test_profile.py" features "$root/ph-full" "$fresh" "$night/profile-history.jsonl.gz" "$fresh/profile-features" --cases "$name" --coedit "$fresh/retrieved"
for family in symbol profile; do
    "$py" "$code/score_graph_bag.py" "$fresh/inputs" "$fresh/dependencies" "$night/bag-$family" "$fresh/$family" --lexical-cache "$fresh/lexical" --advanced "$fresh/$family-features"
done
"$py" "$code/slate_features.py" "$fresh/$name" "$fresh/lexical" "$fresh/dependencies" "$fresh/symbol-features" "$fresh/slate-features"
"$py" "$code/score_slate.py" "$night/slate-eval/decision.json" "$fresh/slate-features" "$fresh/graph-bag" "$night/slate-eval/budget-45.npz" "$fresh/slate"
args=("graph=$fresh/graph-bag" "symbol=$fresh/symbol" "profile=$fresh/profile" "slate=$fresh/slate" "choice=$fresh/choice-qwen")
for mode in cpu neural; do
    "$py" "$code/score_mixture.py" "$fresh/$name" "$fresh/dependencies" "$night/mix-base-$mode/decision.json" "$fresh/mix-base-$mode" "${args[@]}"
done
if [[ -s "$night/bag-coverage/metrics.json" ]]; then
    "$py" "$code/coverage_features.py" "$root/ph-full" "$fresh" "$night/coverage-final/coverage" "$fresh/coverage-features" --snapshots "$night/coverage-final/snapshots.json" --cases "$name"
    "$py" "$code/score_graph_bag.py" "$fresh/inputs" "$fresh/dependencies" "$night/bag-coverage" "$fresh/coverage" --lexical-cache "$fresh/lexical" --advanced "$fresh/coverage-features"
    for mode in cpu neural; do
        if [[ -s "$night/mix-coverage-$mode/decision.json" ]]; then
            "$py" "$code/score_mixture.py" "$fresh/$name" "$fresh/dependencies" "$night/mix-coverage-$mode/decision.json" "$fresh/mix-coverage-$mode" "${args[@]}" "coverage=$fresh/coverage"
        fi
    done
fi

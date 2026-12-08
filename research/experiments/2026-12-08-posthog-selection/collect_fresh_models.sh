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

if [[ -s "$night/bag-coverage/metrics.json" ]]; then
    for use in astra structural; do
        mode=()
        if [[ "$use" = structural ]]; then mode=(--structural-only); fi
        "$py" "$code/coverage_reference.py" "$fresh/inputs" "$fresh/dependencies" "$fresh/coverage-features" "$fresh/astra-code" "$fresh/ref-module-$use" "${mode[@]}"
    done
    for encoder in initialized replay-only; do
        for variant in single choice; do
            decision="$night/mix-encoder-$encoder-$variant/decision.json"
            if [[ -s "$decision" ]]; then
                "$py" "$code/score_mixture.py" "$fresh/$name" "$fresh/dependencies" "$decision" "$fresh/mix-encoder-$encoder-$variant" "${args[@]}" "coverage=$fresh/coverage" "nomic-$encoder=$fresh/nomic-$encoder"
            fi
        done
    done
    "$py" "$code/coverage_reference.py" "$fresh/inputs" "$fresh/dependencies" "$fresh/coverage-features" "$fresh/astra-shard" "$fresh/astra-shard-module"
fi
"$py" "$code/astra_graph.py" "$fresh/inputs" "$fresh/dependencies" "$fresh/astra-shard" "$fresh/astra-shard-graph" --fuse-only
if [[ -s "$night/bag-line/metrics.json" ]]; then
    "$py" "$code/line_features.py" "$root/ph-full" "$fresh" "$night/line-final/line-coverage" "$fresh/line-features" --snapshots "$night/line-final/snapshots.json" --cases "$name"
    "$py" "$code/score_graph_bag.py" "$fresh/inputs" "$fresh/dependencies" "$night/bag-line" "$fresh/line" --lexical-cache "$fresh/lexical" --advanced "$fresh/line-features"
    "$py" "$code/coverage_reference.py" "$fresh/inputs" "$fresh/dependencies" "$fresh/coverage-features" "$fresh/astra-code" "$fresh/ref-lines-astra" --lines "$fresh/line-features"
    "$py" "$code/coverage_reference.py" "$fresh/inputs" "$fresh/dependencies" "$fresh/coverage-features" "$fresh/astra-shard" "$fresh/astra-shard-lines" --lines "$fresh/line-features"
fi

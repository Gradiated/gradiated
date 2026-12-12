#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
tmp="$night/temporal"
"$py" "$code/temporal_split.py" "$data" "$tmp"
for name in graph coverage; do
    if [[ "$name" = graph ]]; then family=graph-bag; args=(); else family=bag-coverage; args=(--advanced "$night/coverage-features"); fi
    "$py" "$code/graph_bagging.py" "$tmp" "$tmp/night/$family" "${args[@]}"
    for stage in train dev retro; do
        case "$stage" in
            train) input="$tmp/night/mining"; part=oof; oof=(--oof-cases "$input/cases.json");;
            dev) input="$tmp/resume/qwen-ft/dev"; part=$stage; oof=();;
            retro) input="$tmp/resume/allfiles"; part=$stage; oof=();;
        esac
        "$py" "$code/score_graph_bag.py" "$input/inputs" "$night/dependencies" "$tmp/night/$family" "$tmp/night/$family/$part-scores" "${oof[@]}" "${args[@]}" --lexical-cache "$night/portable/cache"
    done
done

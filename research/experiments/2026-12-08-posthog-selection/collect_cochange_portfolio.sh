#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
for d in "$n/temporal" "$data"; do
    bag="$d/night/bag-cochange"
    until [[ -s "$bag/metrics.json" ]]; do sleep 15; done
    for phase in train dev retro; do
        opts=()
        case "$phase" in train) input="$d/night/mining";opts=(--oof-cases "$input/cases.json");;
          dev) input="$d/resume/qwen-ft/dev";; retro) input="$d/resume/allfiles";; esac
        "$py" "$code/score_graph_bag.py" "$input/inputs" "$d/night/dependencies" "$bag" "$bag/$phase" \
            --advanced "$d/night/cochange-features" --lexical-cache "$d/night/portable/cache" "${opts[@]}"
    done
    "$py" "$code/refine_portfolio.py" "$d" "$d/night/cochange-portfolio"
done

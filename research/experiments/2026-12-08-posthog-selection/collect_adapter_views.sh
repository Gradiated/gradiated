#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
night=.agents/runtime/tsel/data/night
if [[ ${1:-} == remote ]]; then
    cd "$HOME/night"
    export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
    mkdir -p adapter-views
    jobs=()
    gpu=0
    for scope in temporal full; do
        corpus=dense; phase=retro
        if [[ $scope == temporal ]]; then corpus=temporal/dense; phase=dev; fi
        for model in stock failure-focused diff-edits; do
            adapter=()
            if [[ $model != stock ]]; then adapter=(--adapter "hard-queries/$scope-$model/fold--1/adapter-7"); fi
            CUDA_VISIBLE_DEVICES=$gpu timeout 970 "$HOME/allfiles/.venv/bin/python" cli/code/adapter_view_scores.py "$corpus" "$phase" "adapter-views/$scope/$model" "${adapter[@]}" > "adapter-views/$scope-$model.log" 2>&1 &
            jobs+=("$!")
            gpu=$((gpu+1))
        done
    done
    status=0
    for job in "${jobs[@]}"; do wait "$job" || status=1; done
    exit "$status"
fi
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" adapter_view_scores.py collect_adapter_views.sh | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
"${remote[@]}" 'bash ~/night/cli/code/collect_adapter_views.sh remote'
"${remote[@]}" 'cd ~/night && tar czf - adapter-views' | tar xzf - -C "$night/remote"

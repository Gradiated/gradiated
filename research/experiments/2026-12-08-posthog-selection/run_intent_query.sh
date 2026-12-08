#!/usr/bin/env bash
set -euo pipefail
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python"
export OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 GIT_NO_LAZY_FETCH=1
cd "$HOME/night"
py="$HOME/allfiles/.venv/bin/python"
for tag in subject path-placebo; do
    pids=()
    for scope in full temporal; do
        original=dense; offset=0
        if [[ "$scope" == temporal ]]; then original=temporal/dense; offset=4; fi
        data="intent-query/$tag-$scope"; out="intent-fits/$tag/$scope"
        mkdir -p "$data" "$out"
        for name in rank encoded models folds.json training-gold.json; do
            ln -sfn "$PWD/$original/$name" "$data/$name"
        done
        for phase in train dev retro; do
            mkdir -p "$data/$phase"
            for record in "$original/$phase/"*.json.gz; do
                sha=$(basename "$record")
                source=$(find "intent-query/$tag/train" "intent-query/$tag/dev" "intent-query/$tag/retro" -name "$sha" -print -quit)
                test -n "$source"
                ln -sfn "$PWD/$source" "$data/$phase/$sha"
            done
        done
        for i in 0 1 2 3; do
            part=$i; if [[ "$i" = 3 ]]; then part=-1; fi
            if [[ -s "$out/fold-$part/completed.json" ]]; then continue; fi
            CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2700 "$py" cli/code/query_tune.py "$data" weak-embed "$out" replay \
                --part "$part" --structural-negatives "hard-queries/$scope.json.gz" --failure-focused > "$out/fold-$part.log" 2>&1 & pids+=("$!")
        done
    done
    status=0; for id in "${pids[@]}"; do wait "$id" || status=1; done
    [[ "$status" = 0 ]] || exit 1
done

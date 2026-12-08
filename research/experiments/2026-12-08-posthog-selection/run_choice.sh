#!/usr/bin/env bash
# Eight independent fits use separate GPUs, including one all-training fit per architecture.
set -euo pipefail
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
pids=()
if [[ "$#" -eq 0 ]]; then set -- reranker coder; fi
for family in "$@"; do
    base=Qwen/Qwen3-Reranker-0.6B
    offset=0
    if [[ "$family" = coder ]]; then base=transfer/coder-base; offset=4; fi
    for fold in 0 1 2 -1; do
        gpu=$((offset+(fold+4)%4))
        folder="choice/models/$family/$fold"
        mkdir -p "$folder"
        (
            export CUDA_VISIBLE_DEVICES="$gpu"
            args=(choice/oof "$folder" --folds choice/folds.json --fold "$fold" --base "$base" --batch 16)
            if [[ "$fold" -eq -1 ]]; then
                "$py" choice_model.py "${args[@]}" --train --separate-eval choice/dev
                "$py" choice_model.py "${args[@]}" --separate-eval choice/retro
            else
                "$py" choice_model.py "${args[@]}" --train
            fi
        ) > "$folder/run.log" 2>&1 &
        pids+=("$!")
    done
done
status=0
for pid in "${pids[@]}"; do wait "$pid" || status=1; done
exit "$status"

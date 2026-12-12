#!/usr/bin/env bash
# Produce out-of-fold Qwen scores for fitting a new all-file ranker.
set -euo pipefail
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
"$py" crossfit.py "$HOME/qwen-ft/train" mining crossfit
for i in $(seq 1 270); do
    if [[ -s transfer/coder/selection.json || -e transfer-done ]]; then break; fi
    sleep 10
done
for fold in 0 1 2; do
    target="crossfit/fold-$fold"
    if [[ ! -e "$target/adapters/epoch-1/ready" ]]; then
        "$py" -m torch.distributed.run --standalone --nproc-per-node 8 train_pointwise.py "$target/train" "$target/adapters" --epochs 1 --batch 64 >"$target/train.log" 2>&1
    fi
    "$py" merge_adapter.py Qwen/Qwen3-Reranker-0.6B "$target/adapters/epoch-1" "$target/merged" >"$target/merge.log" 2>&1
    pids=()
    for i in 0 1 2 3 4 5 6 7; do
        CUDA_VISIBLE_DEVICES=$i "$py" score_pairs.py "$target/inputs" crossfit/oof --model "$target/merged" --qwen --batch 96 --part "$i" --parts 8 >"$target/score-$i.log" 2>&1 &
        pids+=("$!")
    done
    for pid in "${pids[@]}"; do wait "$pid"; done
    echo "completed fold $fold"
done

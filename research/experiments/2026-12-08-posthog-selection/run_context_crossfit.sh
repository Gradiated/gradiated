#!/usr/bin/env bash
set -euo pipefail
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false
for attempt in $(seq 1 400); do
    count=$(find crossfit/oof -name '*.json' 2>/dev/null | wc -l) || true
    if [[ "$count" = 203 ]]; then break; fi
    sleep 12
done
[[ "$count" = 203 ]]
for fold in 0 1 2; do
    target=crossfit/fold-$fold
    mkdir -p "$target/rich-inputs"
    for src in "$target"/inputs/*.json.gz; do
        name=$(basename "$src")
        ln -sfn "$PWD/context-train/inputs/$name" "$target/rich-inputs/$name"
    done
    pids=()
    for i in 0 1 2 3 4 5 6 7; do
        CUDA_VISIBLE_DEVICES=$i "$HOME/allfiles/.venv/bin/python" score_pairs.py "$target/rich-inputs" crossfit/rich-oof --model "$target/merged" --qwen --batch 96 --part "$i" --parts 8 >"$target/rich-$i.log" 2>&1 &
        pids+=("$!")
    done
    for pid in "${pids[@]}"; do wait "$pid"; done
done

#!/usr/bin/env bash
# Score the two October-selected transfer checkpoints on all historical files.
set -euo pipefail
export TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
py="$HOME/allfiles/.venv/bin/python"
pids=()
for spec in reranker:0 reranker:1 coder:2 coder:3; do
    protocol=${spec%:*}
    gpu=${spec#*:}
    part=$((gpu % 2))
    target="transfer/$protocol"
    epoch=$("$py" -c 'import json,sys; print(json.load(open(sys.argv[1]))["chosen"])' "$target/selection.json")
    CUDA_VISIBLE_DEVICES=$gpu "$py" score_pairs.py "$HOME/allfiles/inputs" "$target/retrospective" --model "$target/merged-$epoch" --qwen --protocol "$protocol" --batch 72 --parts 2 --part "$part" >"$target/retrospective-$part.log" 2>&1 &
    pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done

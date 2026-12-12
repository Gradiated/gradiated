#!/usr/bin/env bash
# Wait for four development runs, choose by 1% catch, then score the retrospective cases.
set -euo pipefail
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false
py="$HOME/allfiles/.venv/bin/python"
for attempt in $(seq 1 90); do
    count=$(find listwise/dev-4 -name '*.json' 2>/dev/null | wc -l) || true
    if [[ "$count" = 16 ]]; then break; fi
    sleep 10
done
[[ "$count" = 16 ]]
epoch=$("$py" choose.py "$HOME/qwen-ft/dev/cases.json" listwise/selection.json 1=listwise/dev-1 2=listwise/dev-2 3=listwise/dev-3 4=listwise/dev-4)
# Context dev scores take priority because the representation comparison can guide the next model.
for attempt in $(seq 1 30); do
    count=$(find context-dev/scores -name '*.json' 2>/dev/null | wc -l) || true
    if [[ "$count" = 16 ]]; then break; fi
    sleep 10
done
pids=()
for i in 0 1 2 3 4 5 6 7; do
    CUDA_VISIBLE_DEVICES=$i "$py" score_pairs.py "$HOME/allfiles/inputs" listwise/retrospective --model "listwise/merged-$epoch" --qwen --batch 96 --part "$i" --parts 8 >"listwise/retrospective-$i.log" 2>&1 &
    pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done

#!/usr/bin/env bash
# Run in the campaign's night directory on the development VM.
set -euo pipefail
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false TORCH_COMPILE_DISABLE=1 OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
for attempt in $(seq 1 60); do
    count=$(find mining/scores -name '*.json' 2>/dev/null | wc -l)
    if [[ "$count" = 203 ]]; then break; fi
    sleep 15
done
[[ "$count" = 203 ]]
mkdir -p listwise
if [[ ! -e listwise/adapters/epoch-4/ready ]]; then
    "$py" -m torch.distributed.run --standalone --nproc-per-node 8 listwise.py mining "$HOME/qwen-ft/merged-1" listwise/adapters >listwise/train.log 2>&1
fi
for epoch in 1 2 3 4; do
    if [[ ! -s listwise/merged-$epoch/model.safetensors ]]; then
        "$py" merge_adapter.py "$HOME/qwen-ft/merged-1" "listwise/adapters/epoch-$epoch" "listwise/merged-$epoch" >"listwise/merge-$epoch.log" 2>&1
    fi
    pids=()
    for i in 0 1 2 3 4 5 6 7; do
        CUDA_VISIBLE_DEVICES=$i "$py" "$HOME/allfiles/score_pairs.py" "$HOME/qwen-ft/dev/inputs" "listwise/dev-$epoch" --model "listwise/merged-$epoch" --qwen --batch 96 --part "$i" --parts 8 >"listwise/dev-$epoch-$i.log" 2>&1 &
        pids+=("$!")
    done
    for pid in "${pids[@]}"; do wait "$pid"; done
done

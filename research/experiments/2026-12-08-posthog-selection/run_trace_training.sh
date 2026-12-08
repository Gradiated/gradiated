#!/usr/bin/env bash
# Test runtime dependency evidence as text, first with pointwise weights and then with a fresh fine-tune.
set -euo pipefail
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
for attempt in $(seq 1 270); do
    count=$(find crossfit/rich-oof -name '*.json' 2>/dev/null | wc -l) || true
    if [[ "$count" = 203 ]]; then break; fi
    sleep 12
done
score_dev() {
    local model="$1" out="$2"
    local pids=()
    for i in 0 1 2 3 4 5 6 7; do
        CUDA_VISIBLE_DEVICES=$i "$py" score_pairs.py traced/dev/inputs "$out" --model "$model" --qwen --batch 96 --part "$i" --parts 8 >"$out-$i.log" 2>&1 &
        pids+=("$!")
    done
    for pid in "${pids[@]}"; do wait "$pid"; done
}
score_dev "$HOME/qwen-ft/merged-1" traced/dev-standard
if [[ ! -e traced/adapters/epoch-2/ready ]]; then
    "$py" -m torch.distributed.run --standalone --nproc-per-node 8 train_pointwise.py traced/train traced/adapters --epochs 2 --batch 64 >traced/train.log 2>&1
fi
for epoch in 1 2; do
    "$py" merge_adapter.py Qwen/Qwen3-Reranker-0.6B "traced/adapters/epoch-$epoch" "traced/merged-$epoch" >"traced/merge-$epoch.log" 2>&1
    score_dev "traced/merged-$epoch" "traced/dev-$epoch"
done
chosen=$("$py" choose.py traced/dev/cases.json traced/selection.json standard=traced/dev-standard 1=traced/dev-1 2=traced/dev-2)
model="$HOME/qwen-ft/merged-1"
if [[ "$chosen" != standard ]]; then model="traced/merged-$chosen"; fi
pids=()
for i in 0 1 2 3 4 5 6 7; do
    CUDA_VISIBLE_DEVICES=$i "$py" score_pairs.py traced/retro/inputs traced/retrospective --model "$model" --qwen --batch 96 --part "$i" --parts 8 >"traced/retro-$i.log" 2>&1 &
    pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done

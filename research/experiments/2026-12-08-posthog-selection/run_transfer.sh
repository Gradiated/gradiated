#!/usr/bin/env bash
# Weak supervision first, then replay-confirmed outcomes. Score candidates on October only.
set -euo pipefail
export TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=2 TORCH_COMPILE_DISABLE=1
py="$HOME/allfiles/.venv/bin/python"
mkdir -p transfer
if [[ ! -s transfer/coder-base/config.json ]]; then
    "$py" -c 'from huggingface_hub import model_info,snapshot_download; from pathlib import Path; model="Qwen/Qwen2.5-Coder-0.5B-Instruct"; rev=model_info(model).sha; print(model,rev,flush=True); snapshot_download(model,revision=rev,local_dir="transfer/coder-base",allow_patterns=["*.json","*.safetensors","*.txt","*.jinja","*.model"]); Path("transfer/coder-base/revision.txt").write_text(rev)' >transfer/download.log 2>&1 || true
fi
export HF_HUB_OFFLINE=1
for i in $(seq 1 120); do
    count=$(find listwise/retrospective -name '*.json' 2>/dev/null | wc -l) || true
    if [[ "$count" = 66 ]]; then break; fi
    sleep 10
done
# Admit either model even if the other's download/training fails.
run_arm() {
    local protocol="$1" base="$2"
    local target="transfer/$protocol"
    mkdir -p "$target"
    if [[ ! -e "$target/weak-adapter/epoch-1/ready" ]]; then
        "$py" -m torch.distributed.run --standalone --nproc-per-node 8 train_pointwise.py weak "$target/weak-adapter" --model "$base" --epochs 1 --protocol "$protocol" --batch 96 >"$target/weak.log" 2>&1 || return 1
    fi
    "$py" merge_adapter.py "$base" "$target/weak-adapter/epoch-1" "$target/weak-model" >"$target/weak-merge.log" 2>&1 || return 1
    if [[ ! -e "$target/replay-adapter/epoch-2/ready" ]]; then
        "$py" -m torch.distributed.run --standalone --nproc-per-node 8 train_pointwise.py "$HOME/qwen-ft/train" "$target/replay-adapter" --model "$target/weak-model" --epochs 2 --protocol "$protocol" --batch 96 >"$target/replay.log" 2>&1 || return 1
    fi
    for epoch in 1 2; do
        "$py" merge_adapter.py "$target/weak-model" "$target/replay-adapter/epoch-$epoch" "$target/merged-$epoch" >"$target/merge-$epoch.log" 2>&1 || return 1
        local pids=()
        for i in 0 1 2 3 4 5 6 7; do
            CUDA_VISIBLE_DEVICES=$i "$py" score_pairs.py "$HOME/qwen-ft/dev/inputs" "$target/dev-$epoch" --model "$target/merged-$epoch" --qwen --protocol "$protocol" --batch 96 --part "$i" --parts 8 >"$target/dev-$epoch-$i.log" 2>&1 &
            pids+=("$!")
        done
        for pid in "${pids[@]}"; do wait "$pid" || return 1; done
    done
    "$py" choose.py "$HOME/qwen-ft/dev/cases.json" "$target/selection.json" "1=$target/dev-1" "2=$target/dev-2"
}
run_arm reranker 'Qwen/Qwen3-Reranker-0.6B' || echo 'reranker transfer failed'
if [[ -f transfer/coder-base/revision.txt ]]; then
    run_arm coder "$PWD/transfer/coder-base" || echo 'coder transfer failed'
fi

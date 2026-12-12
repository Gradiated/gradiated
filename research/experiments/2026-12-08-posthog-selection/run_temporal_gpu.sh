#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 PYTHONPATH="$HOME/night/dense/python"
python3 temporal_gpu.py
py="$HOME/allfiles/.venv/bin/python"
pids=()
for family in plain warmed; do
    offset=0;args=()
    if [[ "$family" = warmed ]]; then offset=4; args=(--init query-adapters/pretrain/adapter-3); fi
    mkdir -p "temporal/$family"
    for i in 0 1 2 3; do
        part=$i
        if [[ "$i" = 3 ]]; then part=-1; fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 5400 "$py" query_tune.py temporal/dense weak-embed "temporal/$family" replay --part "$part" "${args[@]}" > "temporal/$family/fold-$part.log" 2>&1 &
        pids+=("$!")
    done
done
for pid in "${pids[@]}"; do wait "$pid"; done

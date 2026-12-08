#!/usr/bin/env bash
set -euo pipefail
py="$HOME/allfiles/.venv/bin/python"
export OMP_NUM_THREADS=2
for family in linear residual budget; do
    pids=()
    for fold in 0 1 2 -1; do
        gpu=$(((fold+4)%4))
        out="slate/models/$family/$fold"
        mkdir -p "$out"
        if [[ ! -s "$out/epoch-45.pt" ]]; then
            CUDA_VISIBLE_DEVICES="$gpu" "$py" slate_rank.py slate "$out" --fold "$fold" --form "$family" > "$out/run.log" 2>&1 &
            pids+=("$!")
        fi
    done
    for pid in "${pids[@]}"; do wait "$pid"; done
done

#!/usr/bin/env bash
set -euo pipefail
export TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 OMP_NUM_THREADS=2
mkdir -p gte-windows
pids=()
for i in 0 1 2 3 4 5 6 7; do
    CUDA_VISIBLE_DEVICES="$i" timeout 10800 "$HOME/allfiles/.venv/bin/python" gte_windows.py dense "$HOME/allfiles/gte-ddp/model" gte-windows --part "$i" > "gte-windows/part-$i.log" 2>&1 &
    pids+=("$!")
done
for id in "${pids[@]}"; do wait "$id"; done

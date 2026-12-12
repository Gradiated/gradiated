#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
py="$HOME/allfiles/.venv/bin/python"
kind=$1
mkdir -p "path-gen/$kind"
case "$kind" in
    weak) exec env CUDA_VISIBLE_DEVICES=4 timeout 5400 "$py" generate_paths.py dense weak-embed path-gen/weak weak;;
    replay) offset=0; init=(); mode=replay;;
    warmed) offset=4; init=(--init path-gen/weak/adapter-3); mode=replay;;
    stock) offset=4; init=(); mode=stock;;
    *) exit 2;;
esac
pids=()
for i in 0 1 2 3; do
    part=$i
    if [[ "$i" = 3 && "$mode" != stock ]]; then part=-1; fi
    CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 7200 "$py" generate_paths.py dense weak-embed "path-gen/$kind" "$mode" --part "$part" "${init[@]}" > "path-gen/$kind/fold-$part.log" 2>&1 &
    pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done

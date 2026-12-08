#!/usr/bin/env bash
set -euo pipefail
export TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 OMP_NUM_THREADS=2
py="$HOME/allfiles/.venv/bin/python"
for tick in $(seq 1 200); do
    if [[ -f dense/corpus-ready && -f dense/models/nomic/snapshot.json && -f dense/models/qwen/snapshot.json ]]; then break; fi
    sleep 10
done
[[ -f dense/corpus-ready ]]
if [[ "$#" -eq 0 ]]; then set -- qwen nomic; fi
jobs=()
for family in "$@"; do
    offset=0; if [[ "$family" = nomic ]]; then offset=4; fi
    for part in 0 1 2 3; do
        CUDA_VISIBLE_DEVICES=$((offset+part)) "$py" dense_encode.py dense "$family" "$part" > "dense/index-$family-$part.log" 2>&1 &
        jobs+=("$!")
    done
done
status=0
for pid in "${jobs[@]}"; do wait "$pid" || status=1; done
exit "$status"

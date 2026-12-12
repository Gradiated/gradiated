#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 PYTHONPATH=$HOME/night/dense/python
py=$HOME/allfiles/.venv/bin/python
jobs=()
for split in full temporal; do
    case "$split" in full) offset=0;a=query-adapters/replay-only;b=query-adapters/initialized;; temporal) offset=4;a=temporal/plain;b=temporal/warmed;; esac
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" = 3 ]]; then part=-1; fi
        out="interpolated/$split/fold-$part";mkdir -p "$out"
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 4600 "$py" adapter_interpolation.py dense "joint/$split.json" "$a" "$b" "$out" --fold "$part" > "$out/run.log" 2>&1 &
        jobs+=("$!")
    done
done
for job in "${jobs[@]}"; do wait "$job"; done

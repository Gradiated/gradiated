#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 PYTHONPATH=$HOME/night/dense/python
py=$HOME/allfiles/.venv/bin/python
mkdir -p token-index; jobs=()
for i in 0 1 2 3; do
    CUDA_VISIBLE_DEVICES=$((4+i)) timeout 6100 "$py" token_index.py dense joint/tokens.sqlite token-index --part "$i" > "token-index/part-$i.log" 2>&1 & jobs+=("$!")
done
for job in "${jobs[@]}"; do wait "$job"; done

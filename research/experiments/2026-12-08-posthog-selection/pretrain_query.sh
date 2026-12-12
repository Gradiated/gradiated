#!/usr/bin/env bash
# Run in the isolated training VM. The weak examples and dense model were prepared locally.
set -euo pipefail
export PYTHONPATH="$HOME/night/dense/python"
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
cd "$HOME/night"
ln -sfn ../dense/models weak-embed/models
ln -sfn docs.sqlite weak-embed/corpus.sqlite
pids=()
for i in 0 1 2 3; do
    CUDA_VISIBLE_DEVICES=$((4+i)) timeout 3600 "$HOME/allfiles/.venv/bin/python" dense_encode.py weak-embed nomic "$i" > "weak-embed/index-$i.log" 2>&1 &
    pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
bash run_query_tune.sh weak
bash run_query_tune.sh initialized

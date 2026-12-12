#!/usr/bin/env bash
set -euo pipefail
export PYTHONPATH="$HOME/night/dense/python"
export OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
py="$HOME/allfiles/.venv/bin/python"
cd "$HOME/night"
ln -sfn ../dense/models weak-large/models
ln -sfn docs.sqlite weak-large/corpus.sqlite
pids=()
for i in 0 1 2 3; do
    CUDA_VISIBLE_DEVICES=$i timeout 2700 "$py" cli/code/dense_encode.py weak-large nomic "$i" --documents-only > "weak-large/index-$i.log" 2>&1 &
    pids+=("$!")
done
for id in "${pids[@]}"; do wait "$id"; done
CUDA_VISIBLE_DEVICES=4 timeout 4200 "$py" query_tune.py dense weak-large weak-large/pretrain weak > weak-large/pretrain.log 2>&1
pids=()
for scope in full temporal; do
    dataset=dense;offset=0
    if [[ "$scope" == temporal ]]; then dataset=temporal/dense;offset=4;fi
    out="weak-large/$scope";mkdir -p "$out"
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" == 3 ]];then part=-1;fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2700 "$py" query_tune.py "$dataset" weak-large "$out" replay --part "$part" \
            --init weak-large/pretrain/adapter-3 > "$out/fold-$part.log" 2>&1 & pids+=("$!")
    done
done
status=0
for id in "${pids[@]}"; do wait "$id" || status=1; done
exit "$status"

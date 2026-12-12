#!/usr/bin/env bash
set -euo pipefail
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python"
export OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 GIT_NO_LAZY_FETCH=1
py="$HOME/allfiles/.venv/bin/python"
cd "$HOME/night"
dest=observed-encoder
"$py" cli/code/observed_encoder_corpus.py "$HOME/ph" reverse-fixes/features "$dest/pairs" "$dest"
"$py" cli/code/weak_dense_corpus.py "$HOME/ph" . "$dest"
ln -sfn ../dense/models "$dest/models"
ln -sfn docs.sqlite "$dest/corpus.sqlite"
CUDA_VISIBLE_DEVICES=5 timeout 1600 "$py" cli/code/dense_encode.py "$dest" nomic 0 --parts 1 --documents-only
CUDA_VISIBLE_DEVICES=5 timeout 1800 "$py" cli/code/query_tune.py dense "$dest" "$dest/pretrain" weak --observed-controls > "$dest/pretrain.log" 2>&1
pids=()
for scope in full temporal; do
    dataset=dense;offset=0
    if [[ "$scope" == temporal ]]; then dataset=temporal/dense;offset=4;fi
    out="$dest/$scope";mkdir -p "$out"
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" = 3 ]]; then part=-1;fi
        if [[ -s "$out/fold-$part/completed.json" ]]; then continue; fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2700 "$py" cli/code/query_tune.py "$dataset" "$dest" "$out" replay \
          --part "$part" --init "$dest/pretrain/adapter-7" > "$out/fold-$part.log" 2>&1 & pids+=("$!")
    done
done
status=0
for id in "${pids[@]}"; do wait "$id" || status=1; done
exit "$status"

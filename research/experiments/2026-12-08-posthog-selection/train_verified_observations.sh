#!/usr/bin/env bash
set -euo pipefail
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python" OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false
cd "$HOME/night"; py="$HOME/allfiles/.venv/bin/python"; out="${1:-verified-ci-encoder}"
"$py" cli/code/verified_observation_pretrain.py archive-shard-encoder-input "$out/pairs" "$out"
CUDA_VISIBLE_DEVICES=6 timeout 1500 "$py" cli/code/query_tune.py dense "$out" "$out/pretrain" weak --observed-controls > "$out/pretrain.log" 2>&1
pids=()
for scope in full temporal; do
    data=dense;offset=0
    if [[ "$scope" == temporal ]]; then data=temporal/dense;offset=4;fi
    mkdir -p "$out/$scope"
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" = 3 ]];then part=-1;fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2100 "$py" cli/code/query_tune.py "$data" "$out" "$out/$scope" replay \
          --part "$part" --init "$out/pretrain/adapter-7" --failure-focused --structural-negatives "hard-queries/$scope.json.gz" > "$out/$scope/fold-$part.log" 2>&1 & pids+=("$!")
    done
done
ok=0;for id in "${pids[@]}";do wait "$id" || ok=1;done
exit "$ok"

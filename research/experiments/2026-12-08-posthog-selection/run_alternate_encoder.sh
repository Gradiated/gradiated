#!/usr/bin/env bash
set -euo pipefail
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python"
export OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false HF_HUB_DISABLE_XET=1
cd "$HOME/night"; py="$HOME/allfiles/.venv/bin/python"; src=cli/code; family="$1"; fit="alternate-encoders/$family"
mkdir -p "$fit"
if [[ "$family" == codet5 && ! -s dense/models/codet5/snapshot.json ]]; then
    timeout 700 "$py" "$src/download_codet5.py" dense/models/codet5 > "$fit/download.log" 2>&1
fi
export HF_HUB_OFFLINE=1
"$py" "$src/alternate_embedding_data.py" setup . "$family"
if [[ "$family" == codet5 ]]; then
    pids=()
    for i in 0 1 2 3 4 5 6 7; do
        CUDA_VISIBLE_DEVICES=$i timeout 3300 "$py" "$src/dense_encode.py" "$fit/full-data" "$family" "$i" --parts 8 --batch 84 > "$fit/index-$i.log" 2>&1 & pids+=("$!")
    done
    ok=0; for id in "${pids[@]}"; do wait "$id" || ok=1; done; [[ "$ok" = 0 ]] || exit 1
    pids=()
    for i in 0 1 2 3; do
        CUDA_VISIBLE_DEVICES=$i timeout 2000 "$py" "$src/dense_rank.py" "$fit/full-data" "$family" raw "$i" > "$fit/raw-$i.log" 2>&1 & pids+=("$!")
    done
    ok=0; for id in "${pids[@]}"; do wait "$id" || ok=1; done; [[ "$ok" = 0 ]] || exit 1
fi
"$py" "$src/alternate_embedding_data.py" temporal . "$family"
pids=()
for scope in full temporal; do
    offset=0; if [[ "$scope" == temporal ]]; then offset=4;fi
    out="$fit/$scope"; mkdir -p "$out"
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" = 3 ]];then part=-1;fi
        if [[ -s "$out/fold-$part/completed.json" ]];then continue;fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2700 "$py" "$src/query_tune.py" "$fit/$scope-data" weak-embed "$out" replay \
          --family "$family" --part "$part" --structural-negatives "hard-queries/$scope.json.gz" --failure-focused > "$out/fold-$part.log" 2>&1 & pids+=("$!")
    done
done
ok=0;for id in "${pids[@]}";do wait "$id" || ok=1;done
exit "$ok"

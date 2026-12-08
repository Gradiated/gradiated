#!/usr/bin/env bash
set -euo pipefail
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python"
export OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 GIT_NO_LAZY_FETCH=1
py="$HOME/allfiles/.venv/bin/python"
cd "$HOME/night"
family=$1
case "$family" in
    shard-warm) input=shard-encoder-input;;
    archive-shard-warm)
        input=archive-shard-encoder-input
        test -s archived-shards/reconstruction.json && test -d archived-shards/dependencies
        mkdir -p "$input"/{corpus,dependencies,encoded/nomic}
        cp -n shard-encoder-input/{corpus.sqlite,labels.json} "$input/"
        cp -aln shard-encoder-input/corpus/. "$input/corpus/"
        cp -aln shard-encoder-input/dependencies/. "$input/dependencies/"
        cp -aln shard-encoder-input/encoded/nomic/. "$input/encoded/nomic/"
        cp -aln archived-shards/dependencies/. "$input/dependencies/"
        "$py" cli/code/pack_shard_queries.py /dev/shm/tsel-archive-objects.git archived-shards "$input"
        ;;
    *) exit 2;;
esac
ln -sfn ../dense/models "$input/models"
dir="shard-encoder/$family";mkdir -p "$dir"
pids=()
for i in 0 1 2 3; do
    CUDA_VISIBLE_DEVICES=$i timeout 3000 "$py" cli/code/dense_encode.py "$input" nomic "$i" --documents-only > "$dir/index-$i.log" 2>&1 & pids+=("$!")
done
for id in "${pids[@]}"; do wait "$id"; done
CUDA_VISIBLE_DEVICES=6 timeout 2700 "$py" cli/code/shard_query_pretrain.py "$input" "$dir/pretrain" > "$dir/pretrain.log" 2>&1
pids=()
for scope in full temporal; do
    dataset=dense;offset=0
    if [[ "$scope" = temporal ]]; then dataset=temporal/dense;offset=4;fi
    out="$dir/$scope";mkdir -p "$out"
    for i in 0 1 2 3; do
        part=$i;if [[ "$i" = 3 ]];then part=-1;fi
        if [[ -s "$out/fold-$part/completed.json" ]]; then continue; fi
        CUDA_VISIBLE_DEVICES=$((offset+i)) timeout 2700 "$py" cli/code/query_tune.py "$dataset" weak-embed "$out" replay \
          --part "$part" --init "$dir/pretrain/adapter-5" --structural-negatives "hard-queries/$scope.json.gz" --failure-focused > "$out/fold-$part.log" 2>&1 & pids+=("$!")
    done
done
ok=0;for id in "${pids[@]}"; do wait "$id" || ok=1;done
exit "$ok"

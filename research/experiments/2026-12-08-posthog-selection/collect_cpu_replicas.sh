#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" cpu_query_benchmark.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
"${remote[@]}" 'cd ~/night; export CUDA_VISIBLE_DEVICES="" PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1; pids=();for prec in fp32 int8;do off=24;if [[ "$prec" = int8 ]];then off=56;fi; for j in 0 1 2 3;do d=cpu-replicas/$prec/$j;mkdir -p $d;timeout 2700 ~/allfiles/.venv/bin/python cli/code/cpu_query_benchmark.py dense cli/weights/remote/query-adapters/failure-focused/fold--1/adapter-7 $d --precision $prec --partition $j --parts 4 --core-offset $((off+j*4)) > $d/run.log 2>&1 & pids+=("$!");done;done;for id in "${pids[@]}";do wait "$id" || true;done'
"${remote[@]}" 'cd ~/night && tar czf - cpu-replicas' | tar xzf - -C "$n/remote"

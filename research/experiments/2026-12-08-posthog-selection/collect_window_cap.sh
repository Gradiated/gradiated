#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" query_window_cap.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
"${remote[@]}" 'cd ~/night; export PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1; pids=();for scope in full temporal; do d=dense;off=0;phase=retro;if [[ "$scope" = temporal ]];then d=temporal/dense;off=4;phase=dev;fi;mkdir -p query-cap/$scope; for j in 0 1 2 3;do f=$j;if [[ "$j" = 3 ]];then f=-1;fi; CUDA_VISIBLE_DEVICES=$((off+j)) timeout 2100 ~/allfiles/.venv/bin/python cli/code/query_window_cap.py "$d" hard-queries/$scope-failure-focused query-cap/$scope --fold "$f" --eval-phase "$phase" > query-cap/$scope/fold-$f.log 2>&1 & pids+=("$!");done;done;ok=0;for id in "${pids[@]}";do wait "$id" || ok=1;done;exit "$ok"'
"${remote[@]}" 'cd ~/night && tar czf - query-cap' | tar xzf - -C "$n/remote"

#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" path_tower.py -C "$PWD/$n" path-tower-input | "${remote[@]}" 'mkdir -p ~/night/path-tower-run && cd ~/night/path-tower-run && tar xzf -'
"${remote[@]}" 'cd ~/night/path-tower-run; export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2; p=$HOME/allfiles/.venv/bin/python; mkdir -p model; CUDA_VISIBLE_DEVICES=2 timeout 2400 $p path_tower.py path-tower-input model weak > model/pretrain.log 2>&1 || exit 1; pids=();for scope in full temporal; do base=0;if [[ "$scope" = temporal ]];then base=4;fi; for j in 0 1 2 3;do f=$j;if [[ "$j" = 3 ]];then f=-1;fi; CUDA_VISIBLE_DEVICES=$((base+j)) timeout 1200 $p path_tower.py path-tower-input model train --scope $scope --fold $f > model/$scope-$f.log 2>&1 & pids+=("$!");done;done;ok=0;for id in "${pids[@]}";do wait "$id" || ok=1;done;exit "$ok"'
"${remote[@]}" 'cd ~/night/path-tower-run && tar czf - model' | tar xzf - -C "$n/path-tower-input"

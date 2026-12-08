#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
end=$((SECONDS+2400));until [[ -s "$n/path-tower-input/model/full/fold--1/complete.json" ]];do ((SECONDS<end)) || exit 1;sleep 20;done
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" benchmark_path_tower.py | "${remote[@]}" 'cd ~/night/path-tower-run && tar xzf -'
"${remote[@]}" 'cd ~/night/path-tower-run && CUDA_VISIBLE_DEVICES="" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python timeout 900 ~/allfiles/.venv/bin/python benchmark_path_tower.py path-tower-input model > model/benchmark.log 2>&1'
"${remote[@]}" 'cd ~/night/path-tower-run && tar czf - model/full/lexical model/temporal/lexical model/resident-cpu.json' | tar xzf - -C "$n/path-tower-input"
OPENBLAS_NUM_THREADS=1 "$root/.venv/bin/python" "$code/path_tower_report.py" "$root/data" "$n/path-tower-results.json"

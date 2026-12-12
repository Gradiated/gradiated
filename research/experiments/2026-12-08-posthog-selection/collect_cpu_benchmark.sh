#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" cpu_query_benchmark.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
for precision in fp32 int8; do
    "${remote[@]}" "cd ~/night && mkdir -p cpu-benchmark/$precision && CUDA_VISIBLE_DEVICES='' PYTHONPATH=\$HOME/night/cli/python:\$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 timeout 2700 ~/allfiles/.venv/bin/python cli/code/cpu_query_benchmark.py dense cli/weights/remote/query-adapters/failure-focused/fold--1/adapter-7 cpu-benchmark/$precision --precision $precision > cpu-benchmark/$precision/run.log 2>&1" || true
    "${remote[@]}" "cd ~/night && tar czf - cpu-benchmark/$precision" | tar xzf - -C "$n/remote"
done

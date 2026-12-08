#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
"${remote[@]}" 'set -e;cd ~/night; export PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 CUDA_VISIBLE_DEVICES=7; timeout 3300 ~/allfiles/.venv/bin/python cli/code/benchmark_cli.py cli/cli-benchmark-plan.json.gz ~/ph cli/weights dense/models/nomic cli/focused-benchmark --model portfolio-focused --cache /dev/shm/tsel-focused-cli-cross-pr'
mkdir -p "$n/remote/cli/focused-benchmark"
"${remote[@]}" 'cd ~/night && tar czf - cli/focused-benchmark/*.json' | tar xzf - -C "$n/remote"
"$root/.venv/bin/python" "$code/cli_latency_report.py" "$n/cli-benchmark-plan.json.gz" "$n/remote/cli/focused-benchmark" "$n/portfolio-failure-focused/retro" "$n/focused-cli-timings.json" --model 'failure-focused portfolio'

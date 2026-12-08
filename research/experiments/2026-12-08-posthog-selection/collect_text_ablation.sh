#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;n="$root/data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" inference_text_ablation.py query_tune.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
"${remote[@]}" 'cd ~/night; export PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1; mkdir -p text-ablation; CUDA_VISIBLE_DEVICES=0 timeout 1800 ~/allfiles/.venv/bin/python cli/code/inference_text_ablation.py dense hard-queries/full-failure-focused/fold--1/adapter-7 text-ablation/full --phase retro > text-ablation/full.log 2>&1 & first=$!; CUDA_VISIBLE_DEVICES=1 timeout 1800 ~/allfiles/.venv/bin/python cli/code/inference_text_ablation.py temporal/dense hard-queries/temporal-failure-focused/fold--1/adapter-7 text-ablation/temporal --phase dev > text-ablation/temporal.log 2>&1 & second=$!; wait "$first" && wait "$second"'
"${remote[@]}" 'cd ~/night && tar czf - text-ablation' | tar xzf - -C "$n/remote"

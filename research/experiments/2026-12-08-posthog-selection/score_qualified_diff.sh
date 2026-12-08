#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
kind=${1:?diff-edits or diff-sides};case "$kind" in diff-edits|diff-sides);;*)exit 2;;esac
export OPENBLAS_NUM_THREADS=1
"$py" "$code/qualify_diff_candidate.py" "$n" "$kind"
epoch=$(jq -er '.selected[0]' "$n/query-eval-$kind/decision.json")
mkdir -p "$n/remote/query-adapters/$kind/fold--1"
ln -sfn "$(realpath "$n/remote/hard-queries/full-$kind/fold--1/adapter-$epoch")" "$n/remote/query-adapters/$kind/fold--1/adapter-$epoch"
PYTHONPATH=tools/gradctl/src python3 "$code/backup_retrieval.py" "$n" "$n/$kind-archive" --prefix "posthog-test-selection/2026-12-08-overnight/$kind" \
    --include "$kind-lock/*.json" --include "query-eval-$kind/decision.json" --include "portfolio-$kind/decision.json" --include "remote/query-adapters/$kind/fold--1/adapter-$epoch/adapter*"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" infer_code_query.py select_tests.py query_tune.py dense_rank.py portfolio.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$n" "query-eval-$kind/decision.json" "portfolio-$kind/decision.json" | "${remote[@]}" 'cd ~/night/cli/weights && tar xzf -'
"${remote[@]}" "cd ~/night; set -e; mkdir -p cli/weights/remote/query-adapters/$kind/fold--1; ln -sfn \$HOME/night/hard-queries/full-$kind/fold--1/adapter-$epoch cli/weights/remote/query-adapters/$kind/fold--1/adapter-$epoch; export CUDA_VISIBLE_DEVICES=2 PYTHONPATH=\$HOME/night/cli/python:\$HOME/night/dense/python OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false; timeout 1100 ~/allfiles/.venv/bin/python cli/code/benchmark_cli.py stacked-ci/cli-plan.json.gz ~/ph cli/weights dense/models/nomic stacked-ci/$kind --cache cli/benchmark/cache --model portfolio-$kind > stacked-ci/$kind.log 2>&1"
mkdir -p "$n/stacked-ci/$kind"
"${remote[@]}" "cd ~/night/stacked-ci/$kind && find . -maxdepth 1 -name '????????????????????????????????????????.json' -print0 | tar --null -T - -czf -" | tar xzf - -C "$n/stacked-ci/$kind"
"${remote[@]}" "cd ~/night; export CUDA_VISIBLE_DEVICES=1 PYTHONPATH=\$HOME/night/cli/python:\$HOME/night/dense/python OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false; timeout 1000 ~/allfiles/.venv/bin/python cli/code/query_tune.py dense weak-embed hard-queries/full-$kind predict --init hard-queries/full-$kind/fold--1/adapter-$epoch --part -1 --diff-view ${kind#diff-}"
"${remote[@]}" "cd ~/night && tar czf - hard-queries/full-$kind/fold--1/epoch-$epoch/fresh" | tar xzf - -C "$n/remote"
"$py" "$code/score_dense.py" "$n/dense" "$n/query-eval-$kind/decision.json" "$n/remote/hard-queries/full-$kind" "$n/fresh-v2/graph-bag" "$n/fresh-v2/nomic-$kind"
"$py" "$code/portfolio.py" "$data" "$n/fresh-v2/portfolio-$kind" --encoder "$kind" --fresh "$n/fresh-v2" --decision "$n/portfolio-$kind/decision.json"

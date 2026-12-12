#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
"$py" "$code/stock_teacher_queries.py" slates "$n"
tar czf - -C "$PWD/$n" semantic-teacher/inputs -C "$PWD/$code" score_pairs.py prompt.py run_hard_queries.sh query_tune.py dense_rank.py | "${remote[@]}" 'cd ~/night && tar xzf -'
"${remote[@]}" 'cd ~/night;set -e;export HF_HUB_OFFLINE=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false; model="$HOME/.cache/huggingface/hub/models--Qwen--Qwen3-Reranker-0.6B/snapshots/e61197ed45024b0ed8a2d74b80b4d909f1255473";ids=();for i in {0..7};do CUDA_VISIBLE_DEVICES=$i timeout 1000 ~/allfiles/.venv/bin/python score_pairs.py semantic-teacher/inputs semantic-teacher/scores --model "$model" --qwen --batch 96 --parts 8 --part "$i" > semantic-teacher/score-$i.log 2>&1 & ids+=("$!");done;ok=0;for id in "${ids[@]}";do wait "$id" || ok=1;done;exit "$ok"'
"${remote[@]}" 'cd ~/night && tar czf - semantic-teacher/scores' | tar xzf - -C "$n"
"$py" "$code/stock_teacher_queries.py" teachers "$n"
tar czf - -C "$n" teacher-qwen teacher-nomic | "${remote[@]}" 'cd ~/night && tar xzf -'
for kind in distill-qwen distill-nomic; do
    "${remote[@]}" "cd ~/night && bash run_hard_queries.sh $kind"
    for scope in temporal full; do
        dir="hard-queries/$scope-$kind"
        if [[ "$scope" == temporal ]]; then d="$n/temporal";raw="$d/night/raw/nomic";else d="$data";raw="$n/remote/dense/rank/nomic";fi
        "${remote[@]}" "cd ~/night && tar czf - $dir" | tar xzf - -C "$n/remote"
        "$py" "$code/dense_eval.py" "$d" "$kind" "$n/remote/$dir" "$d/night/query-eval-$kind" --epochs 2 7 --raw-root "$raw"
        "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$kind" --encoder "$kind"
    done
done

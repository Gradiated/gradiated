#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" query_tune.py dense_rank.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
case ${1:-both} in both) levels=(1 3);; 1|3) levels=("$1");; *) exit 2;; esac
for copies in "${levels[@]}";do
    fit="archive-mix-$copies"
    "${remote[@]}" "cd ~/night && bash -s -- $copies" <<'REMOTE'
set -eu
copies=$1;fit="archive-mix-$copies";export PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
test -s extended-ci-encoder/counts.json
pids=();for scope in full temporal; do base=0;d=dense;if [[ "$scope" = temporal ]];then base=4;d=temporal/dense;fi
    out="$fit/$scope";mkdir -p "$out"; for j in 0 1 2 3;do f=$j;if [[ "$j" = 3 ]];then f=-1;fi
        if [[ -s "$out/fold-$f/completed.json" ]];then continue;fi
        CUDA_VISIBLE_DEVICES=$((base+j)) timeout 1800 ~/allfiles/.venv/bin/python cli/code/query_tune.py "$d" weak-embed "$out" replay --part "$f" --failure-focused --structural-negatives "hard-queries/$scope.json.gz" --observed-replay extended-ci-encoder --observed-copies "$copies" > "$out/fold-$f.log" 2>&1 & pids+=("$!")
    done
done
ok=0;for id in "${pids[@]}";do wait "$id" || ok=1;done;exit "$ok"
REMOTE
    for scope in temporal full;do
        raw="$n/remote/dense/rank/nomic";d="$data"
        if [[ "$scope" = temporal ]];then raw="$n/temporal/night/raw/nomic";d="$n/temporal";fi
        "${remote[@]}" "cd ~/night && tar czf - $fit/$scope" | tar xzf - -C "$n/remote"
        "$py" "$code/dense_eval.py" "$d" "$fit" "$n/remote/$fit/$scope" "$d/night/query-eval-$fit" --epochs 2 7 --raw-root "$raw"
        "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$fit" --encoder "$fit"
    done
done

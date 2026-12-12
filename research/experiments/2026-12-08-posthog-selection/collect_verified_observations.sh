#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
stage=""
for at in 0515 0625; do
    end=$(date -u -d "2026-12-08 ${at:0:2}:${at:2:2}Z +7 minutes" +%s)
    candidate="$n/archived-observations/stages/$at"
    until [[ -s "$candidate/audit.json" ]]; do
        if (( $(date +%s)>end ));then break;fi
        sleep 20
    done
    if [[ -d "$candidate/pairs" ]] && (( $(find "$candidate/pairs" -name '*.npz' | wc -l)>=5 )); then stage=$candidate;break;fi
done
if [[ -z "$stage" ]];then echo "Fewer than five verified historical training changes";exit 0;fi
tar czf - -C "$code" verified_observation_pretrain.py train_verified_observations.sh | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
tar czf - -C "$stage" pairs | "${remote[@]}" 'mkdir -p ~/night/verified-ci-encoder && cd ~/night/verified-ci-encoder && tar xzf -'
"${remote[@]}" 'cd ~/night && bash cli/code/train_verified_observations.sh'
for scope in temporal full; do
    d="$data";raw="$n/remote/dense/rank/nomic";if [[ "$scope" = temporal ]];then d="$n/temporal";raw="$d/night/raw/nomic";fi
    path="verified-ci-encoder/$scope"
    "${remote[@]}" "cd ~/night && tar czf - $path verified-ci-encoder/counts.json" | tar xzf - -C "$n/remote"
    "$py" "$code/dense_eval.py" "$d" verified-ci "$n/remote/$path" "$d/night/query-eval-verified-ci" --epochs 2 7 --raw-root "$raw"
    "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-verified-ci" --encoder verified-ci
done

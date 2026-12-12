#!/usr/bin/env bash
# Apply both trained encoders to blind inputs as inventories become available.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night";f="$n/fresh-v2"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" predict_joint.py | "${remote[@]}" 'cd ~/night && tar xzf -'
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00 UTC' +%s) )); do
    count=$(find "$n/dense/fresh" -name '*.json.gz' | wc -l)
    ready=$(find "$f/nomic-joint-replay" -name '*.json' 2>/dev/null | wc -l || true)
    if [[ "$count" -gt "$ready" && -s "$n/eval-joint-warmed/metrics.json" ]]; then
        # The corpus writer holds its own lock until the local and remote SQLite snapshot transfer has finished.
        (
            flock -s 9
            "${remote[@]}" 'cd ~/night && OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 "$HOME/allfiles/.venv/bin/python" joint_doc_tokens.py dense joint/tokens.sqlite'
        ) 9>"$n/dense/fresh-collect.lock"
        for kind in replay warmed; do
            ep=$(jq -er '.selected[0]' "$n/eval-joint-$kind/decision.json")
            [[ "$ep" = 2 || "$ep" = 6 ]]
            "${remote[@]}" "cd ~/night && export OMP_NUM_THREADS=2 PYTHONPATH=\$HOME/night/dense/python TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 && CUDA_VISIBLE_DEVICES=1 timeout 3600 \$HOME/allfiles/.venv/bin/python predict_joint.py dense joint/tokens.sqlite joint/full-$kind/fold--1/adapter-$ep joint/full-$kind joint/fresh-index-$kind-$ep --epoch $ep"
            "${remote[@]}" "cd ~/night && tar czf - joint/full-$kind/fold--1/epoch-$ep/fresh" | tar xzf - -C "$n/remote"
            "$py" "$code/score_dense.py" "$n/dense" "$n/eval-joint-$kind/decision.json" "$n/remote/joint/full-$kind" "$f/graph-bag" "$f/nomic-joint-$kind"
        done
    fi
    for kind in joint-replay joint-warmed; do
        if [[ -s "$n/portfolio-$kind/decision.json" ]]; then
            "$py" "$code/portfolio.py" "$data" "$f/portfolio-$kind" --encoder "$kind" --fresh "$f" --decision "$n/portfolio-$kind/decision.json"
        fi
    done
    sleep 120
done

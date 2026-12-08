#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
n="$data/night"
tmp="$n/temporal"
d="$tmp/night"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
"$py" "$code/temporal_history.py" "$data"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
(
    tar czf - -C "$code" slate_rank.py run_slate.sh | "${remote[@]}" 'cd ~/night/temporal && tar xzf -'
    tar --dereference -czf - -C "$d" slate | "${remote[@]}" 'cd ~/night/temporal && tar xzf -'
    "${remote[@]}" 'cd ~/night/temporal && timeout 5400 bash run_slate.sh'
    "${remote[@]}" 'cd ~/night/temporal && tar czf - slate/models' | tar xzf - -C "$d"
    "$py" "$code/slate_eval.py" "$tmp" "$d/slate/models" "$d/slate-eval"
) > "$d/slate.log" 2>&1 &
slate_job=$!
for stage in train dev retro; do
    case "$stage" in
        train) path="$d/mining";;
        dev) path="$tmp/resume/qwen-ft/dev";;
        retro) path="$tmp/resume/allfiles";;
    esac
    "$py" "$code/retrieve_history.py" "$tmp" "$d/retrieved" --references "$d/references.json.gz" --fresh "$path/cases.json"
    "$py" "$code/test_profile.py" features "$root/ph-full" "$path" "$d/history.jsonl.gz" "$d/profile-features" --coedit "$d/retrieved"
done
for name in symbol profile; do
    if [[ "$name" = symbol ]]; then features="$n/symbol-graph"; else features="$d/profile-features"; fi
    "$py" "$code/graph_bagging.py" "$tmp" "$d/bag-$name" --advanced "$features"
    for stage in train dev retro; do
        case "$stage" in
            train) path="$d/mining"; oof=(--oof-cases "$path/cases.json");;
            dev) path="$tmp/resume/qwen-ft/dev"; oof=();;
            retro) path="$tmp/resume/allfiles"; oof=();;
        esac
        "$py" "$code/score_graph_bag.py" "$path/inputs" "$n/dependencies" "$d/bag-$name" "$d/bag-$name/$stage" \
            --advanced "$features" --lexical-cache "$n/portable/cache" "${oof[@]}"
    done
done
wait "$slate_job"
for names in train/oof dev/dev retro/retro; do
    ln -sfn "${names#*/}-scores" "$d/bag-coverage/${names%/*}"
done
"$py" "$code/rank_mixture.py" "$tmp" "$d/mix-coverage-cpu" --coverage --cpu-only
for entry in warmed/initialized plain/replay-only; do
    source="eval-temporal-${entry%/*}"
    while [[ ! -s "$d/$source/metrics.json" ]]; do sleep 25; done
    ln -sfn "$source" "$d/query-eval-${entry#*/}"
    "$py" "$code/portfolio.py" "$tmp" "$d/portfolio-${entry#*/}" --encoder "${entry#*/}"
done

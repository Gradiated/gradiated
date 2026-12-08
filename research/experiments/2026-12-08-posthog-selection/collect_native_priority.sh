#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night";f="$n/fresh-v2"
py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
mkdir -p "$n/native-sets" "$f/native"
cp "$n/remote/native-policy/results/"*.json "$n/native-sets/"
for kind in initialized replay-only; do
    d="$n/temporal"
    "$py" "$code/portfolio.py" "$d" "$d/night/portfolio-$kind-full" --encoder "$kind" --full-output > "$d/night/portfolio-$kind-full.log" 2>&1
done
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:43:00 UTC' +%s) )); do
    "${remote[@]}" 'cd ~/night/native-policy/earlier && find . -maxdepth 1 -name "*.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$n/native-sets"
    "${remote[@]}" 'cd ~/night/native-policy/fresh && find . -maxdepth 1 -name "*.json" -print0 | tar --null -T - -czf -' | tar xzf - -C "$f/native"
    if [[ $(find "$n/native-sets" -name '*.json' | wc -l) = 285 ]]; then
        for d in "$data" "$n/temporal"; do
            for name in portfolio-initialized portfolio-replay-only mix-coverage-cpu; do
                if [[ ! -s "$d/night/native-prior-$name/metrics.json" ]]; then
                    "$py" "$code/native_priority.py" "$d" "$n/native-sets" "$d/night/native-prior-$name" --channel "$name"
                fi
            done
        done
    fi
    for kind in initialized replay-only; do
        name="portfolio-$kind"
        "$py" "$code/portfolio.py" "$data" "$f/$name-full" --encoder "$kind" --full-output --fresh "$f" --decision "$n/$name/decision.json"
        if [[ -s "$n/native-prior-$name/metrics.json" ]]; then
            "$py" "$code/native_priority.py" "$data" "$f/native" "$f/native-prior-$name" --channel "$name" --fresh "$f" --decision "$n/native-prior-$name/decision.json"
        fi
    done
    # Fixed high-priority native masks are also supplied to the zero-shot reference.
    for ref in ref-module-astra astra-shard-module; do
        decision="$n/native-fixed-$ref.json"
        if [[ ! -s "$decision" ]]; then
            python3 -c 'import json,sys;json.dump(dict(channel=sys.argv[1],selected=20),open(sys.argv[2],"w"))' "$ref" "$decision"
        fi
        "$py" "$code/native_priority.py" "$data" "$f/native" "$f/native-$ref" --channel "$ref" --fresh "$f" --decision "$decision"
    done
    sleep 80
done

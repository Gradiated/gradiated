#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
target="$night/strict-retro"
py="$root/.venv/bin/python"
mkdir -p "$target/raw"
end=$((SECONDS+9000))
while (( SECONDS < end )); do
    completed=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'find ~/retro-audit/strict -name "*.result.json" | wc -l')
    if [[ "$completed" = 66 ]]; then break; fi
    sleep 45
done
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/retro-audit/strict; tar czf - *.result.json' | tar xzf - -C "$target/raw"
"$py" "$code/strict_historical.py" "$data/resume/allfiles/cases.json" "$target/cases.json" --results "$target/raw"
if [[ $(jq length "$target/cases.json") -gt 0 ]]; then
    "$py" "$code/compare.py" "$target/cases.json" "$target/metrics.json" "astra_fusion=$night/astra-graph-fusion-retro" "astra_code=$night/astra-code-nov" "predeclared_tree=$night/dependency-retro" "cpu_mixture=$night/mix-base-cpu/retro"
fi

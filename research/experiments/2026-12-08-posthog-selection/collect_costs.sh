#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"
night="$data/night"
end=$((SECONDS+10000))
while (( SECONDS < end )); do
    complete=$(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; for name in oct31 nov30; do n=$(python3 -c "import json,sys; print(len(json.load(open(sys.argv[1]))[\"paths\"]))" "coverage/$name/inventory.json"); records=$(find "test-costs/$name" -name "[01]-*.json" 2>/dev/null | wc -l); if (( records == 2*((n+99)/100) )); then echo ok; fi; done' | awk '$1=="ok"{n++} END{print n+0}')
    if [[ "$complete" = 2 ]]; then break; fi
    sleep 45
done
mkdir -p "$night/costs-final"
tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 -- 'cd ~/night; tar czf - test-costs/{oct31,nov30}/[01]-*.json' | tar xzf - -C "$night/costs-final"
"$root/.venv/bin/python" "$code/suite_cost_report.py" "$root/ph-full" "$data/resume/allfiles" "$night/costs-final/test-costs" "$night/costs-final/metrics.json" "astra_fusion=$night/astra-graph-fusion-retro" "astra_code=$night/astra-code-nov" "tree=$night/dependency-retro" "diffusion=$night/heuristic-retro" "cpu_mixture=$night/mix-base-cpu/retro" "qwen_choice=$night/choice-fusion/reranker-retro"

#!/usr/bin/env bash
# Score the stronger controls on the identical fully covered retrospective cohort once all requests land.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
end=$(date -u -d '2026-12-08 06:47Z' +%s)
until [[ $(find "$n/astra-shard-module-retro" -maxdepth 1 -name '*.json' | wc -l) = 66 ]]; do
    if (( $(date +%s)>=end )); then break; fi
    sleep 45
done
"$py" "$code/sharded_comparison.py" "$data" "$n/historical-sharded-matched.json"
"$py" "$code/inference_cost_report.py" "$data" "$n/historical-inference-costs.json"
if [[ $(find "$n/astra-shard-module-retro" -maxdepth 1 -name '*.json' | wc -l) = 66 ]]; then
    "$py" "$code/failure_slices.py" "$data" "$n/historical-failure-slices.json"
    "$py" "$code/suite_cost_report.py" "$root/ph-full" "$data/resume/allfiles" "$n/costs-all/test-costs" "$n/historical-native-worker-costs.json" \
      --native "$n/native-sets" "focused=$n/portfolio-failure-focused/retro" "replay=$n/portfolio-replay-only/retro" \
      "astra=$n/ref-module-astra-retro" "initialized=$n/portfolio-initialized/retro" "astra_sharded_coverage=$n/astra-shard-module-retro"
    "$py" "$code/worker_budget.py" "$root/ph-full" "$data" "$n/costs-all/test-costs" "$n/historical-worker-budget" --portfolio --focused --sharded
fi

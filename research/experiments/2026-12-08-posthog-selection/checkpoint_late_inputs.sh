#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection; n=.agents/runtime/tsel/data/night
for panel in followon package; do
    time=05:40; if [[ "$panel" = package ]]; then time=06:10; fi
    target=$(date -u -d "2026-12-08 ${time}Z" +%s)
    while (( $(date +%s)<target )); do sleep 15; done
    python3 "$code/prediction_checkpoint.py" "$n" "$panel" "$n/$panel-preopening"
    PYTHONPATH=tools/gradctl/src python3 "$code/backup_retrieval.py" "$n" "$n/$panel-preopening-archive" \
      --prefix "posthog-test-selection/2026-12-08-overnight/$panel-preopening" --include "$panel-preopening/*.json"
done

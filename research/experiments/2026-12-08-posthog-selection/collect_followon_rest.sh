#!/usr/bin/env bash
# Continue the rate-limited archive harvest once the reported public GitHub quota resets.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night"
while (( $(date -u +%s) < $(date -u -d '2026-12-08 02:50:00 UTC' +%s) )); do sleep 45; done
timeout 2400 "$root/.venv/bin/python" "$code/repair_parents.py" "$data" --limit 48 --follow-on --batch remaining
cat "$n/repair-followon-first-parents.jsonl" "$n/repair-followon-rest-parents.jsonl" > "$n/repair-followon-together.tmp"
mv "$n/repair-followon-together.tmp" "$n/repair-followon-parents.jsonl"
python3 "$code/branch_audit.py" "$data"
timeout 11100 bash "$code/launch_followon.sh" rest

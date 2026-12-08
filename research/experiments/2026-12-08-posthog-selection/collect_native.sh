#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data";n="$data/night"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
end=$((SECONDS+7600))
while (( SECONDS<end )); do
    count=$("${remote[@]}" 'cd ~/night && find native-policy/results -name "*.json" 2>/dev/null | wc -l')
    if [[ "$count" = 66 ]]; then break; fi
    sleep 45
done
[[ "$count" = 66 ]]
"${remote[@]}" 'cd ~/night && tar czf - native-policy/results' | tar xzf - -C "$n/remote"
"$root/.venv/bin/python" "$code/native_report.py" "$data/resume/allfiles" "$n/remote/native-policy/results" "$n/dependencies" "$n/native-policy-metrics.json"

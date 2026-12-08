#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" archived_assertion_replay.py | "${remote[@]}" 'mkdir -p ~/night/archived-rebuilt && cd ~/night/archived-rebuilt && tar xzf -'
"${remote[@]}" 'set -e; cd ~/night; stop=$(date -u -d "2026-12-08 06:37Z" +%s); while (( $(date +%s)<stop )); do left=$((stop-$(date +%s))); timeout "$left" python3 archived-rebuilt/archived_assertion_replay.py /dev/shm/tsel-archive-objects.git archived-shards/assertions.jsonl archived-rebuilt/results /dev/shm/tsel-archive-rebuilt-worktrees --workers 3 --retry-inconclusive archived-shards/assertion-results >> archived-rebuilt/run.log 2>&1 || break; if [[ $(find archived-rebuilt/results -name "*.json" | wc -l) = 64 ]];then break;fi; sleep 40;done'

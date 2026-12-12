#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
night=.agents/runtime/tsel/data/night
panel="$night/package-panel"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
end=$((SECONDS+1300))
until [[ -s "$panel/frame.json" ]]; do (( SECONDS<end )) || exit 1; sleep 10; done
tar czf - -C "$code" replay.py -C "$PWD/$panel" frame.json states.jsonl |
    "${remote[@]}" 'mkdir -p ~/night/package-panel && cd ~/night/package-panel && tar xzf -'
"${remote[@]}" 'cd ~/night/package-panel && bash -s' <<'REMOTE'
set -eu
if ! test -s states.jsonl; then exit 0; fi
for index in 500 501; do
    if ! test -d "$HOME/wt$index"; then git -C "$HOME/ph" worktree add --detach "$HOME/wt$index" HEAD >/dev/null 2>&1; fi
done
seconds=$(( $(date -u -d '2026-12-08 06:45Z' +%s)-$(date -u +%s) ))
timeout "$seconds" python3 -u replay.py states.jsonl replays --offset 500 --worktrees 2 --jest-workers 5 > runner.log 2>&1
REMOTE

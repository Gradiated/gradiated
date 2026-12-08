#!/usr/bin/env bash
# Use completed dedicated replay worktrees without racing the original queues.
set -euo pipefail
part="$1"
if [[ "$part" = 0 ]]; then
    prior='^python3 -u replay.py fresh-states.jsonl fresh-replay '
    offset=1; workers=3
else
    prior='^python3 -u replay.py retry-states.jsonl fresh-retry '
    offset=4; workers=4
fi
for i in $(seq 1 540); do
    if ! pgrep -u ubuntu -f "$prior" >/dev/null; then break; fi
    sleep 12
done
if pgrep -u ubuntu -f "$prior" >/dev/null; then exit 2; fi
exec python3 -u replay.py "reserve-$part.jsonl" "reserve-replay-$part" --offset "$offset" --worktrees "$workers" --jest-workers 8

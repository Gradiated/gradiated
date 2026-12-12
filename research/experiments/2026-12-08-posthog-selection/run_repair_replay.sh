#!/usr/bin/env bash
# Each partition owns worktrees from a dedicated earlier replay queue once it exits.
set -euo pipefail
id=${1:?pass 0, 1, or 2}
case "$id" in
    0) prior='^python3 -u replay.py states.jsonl strict '; offset=8; workers=5;;
    1) prior='^python3 -u replay.py reserve-0.jsonl reserve-replay-0 '; offset=1; workers=3;;
    2) prior='^python3 -u replay.py reserve-1.jsonl reserve-replay-1 '; offset=4; workers=4;;
    *) exit 2;;
esac
end=$((SECONDS+5400))
while pgrep -u ubuntu -f "$prior" >/dev/null; do
    if (( SECONDS > end )); then exit 2; fi
    sleep 25
done
exec timeout 14400 python3 -u replay.py "repair-$id.jsonl" "repair-replay-$id" --offset "$offset" --worktrees "$workers" --jest-workers 5

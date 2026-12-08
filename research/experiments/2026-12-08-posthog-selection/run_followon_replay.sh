#!/usr/bin/env bash
set -euo pipefail
batch=${1:?first or rest}
if [[ "$#" = 1 ]]; then
    jobs=()
    for part in 0 1 2; do
        bash "$0" "$batch" "$part" > "followon-$batch-$part.log" 2>&1 & jobs+=("$!")
    done
    for job in "${jobs[@]}"; do wait "$job"; done
    exit 0
fi
part=${2:?0 to 2}
case "$part" in
    0) offset=9;workers=4;;
    1) offset=1;workers=3;;
    2) offset=4;workers=4;;
    *) exit 2;;
esac
case "$batch" in
    first) manifest="repair-$part.jsonl"; previous="repair-replay-$part";;
    rest) manifest="followon-first-$part.jsonl"; previous="followon-first-replay-$part";;
    *) exit 2;;
esac
end=$((SECONDS+12500))
expected=$(wc -l < "$manifest")
while [[ $(find "$previous" -name '*.result.json' 2>/dev/null | wc -l || true) -lt "$expected" ]]; do
    if (( SECONDS>end )); then exit 2; fi
    sleep 45
done
exec timeout 12600 python3 -u replay.py "followon-$batch-$part.jsonl" "followon-$batch-replay-$part" --offset "$offset" --worktrees "$workers" --jest-workers 5

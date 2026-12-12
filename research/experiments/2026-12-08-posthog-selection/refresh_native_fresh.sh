#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
n=.agents/runtime/tsel/data/night
f="$n/fresh-v2"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:37:00 UTC' +%s) )); do
    python3 - "$f" <<'PY'
import json,pathlib,sys
f=pathlib.Path(sys.argv[1])
rows=json.loads((f/'blind-cases.json').read_text())
(f/'native-fresh.jsonl').write_text(''.join(json.dumps(dict(sha=r['sha'],base_tip=r['merge_base'],created=r['day']))+'\n'
                                            for r in rows if r.get('day')))
PY
    tar czf - -C "$f" native-fresh.jsonl | "${remote[@]}" 'cd ~/night/native-policy && tar xzf -'
    "${remote[@]}" 'cd ~/night/native-policy && timeout 6500 python3 -u native_policy.py native-fresh.jsonl fresh --workers 4 --prefix tsel-native-fresh >> fresh.log 2>&1' || true
    sleep 80
done

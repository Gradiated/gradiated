#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night"
until [[ -s "$n/frontend-repair/frame.json" ]]; do sleep 8; done
cp "$n/frontend-repair/frame.json" "$code/frontend_repair_frame.json"
python3 "$code/branch_audit.py" "$data"
python3 - "$n" <<'PY'
import json,pathlib,sys
n=pathlib.Path(sys.argv[1]);states=list(map(json.loads,(n/"frontend-repair-parents.jsonl").open()))
for i in range(2):(n/f"frontend-target-{i}.jsonl").write_text("".join(json.dumps(r)+"\n" for r in states[i::2]))
PY
if [[ ! -s "$n/frontend-repair-parents.jsonl" ]]; then exit 0; fi
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$n" frontend-repair-parents.jsonl frontend-target-{0,1}.jsonl | "${remote[@]}" 'cd ~/night && tar xzf -'
"${remote[@]}" 'cd ~/night && python3 -' <<'PY'
from pathlib import Path
import json,subprocess
rows=list(map(json.loads,open("frontend-repair-parents.jsonl")))
subprocess.run(["git","-C",str(Path.home()/"ph"),"fetch","--no-tags","--no-write-fetch-head","origin",
                *[f"refs/pull/{r['pr']}/head:refs/tsel/frontend-repair/{r['pr']}" for r in rows]],timeout=750,check=True)
PY
"${remote[@]}" 'cd ~/night && bash -s' <<'REMOTE'
set -eu
jobs=()
for i in 0 1; do
    offset=0
    if [[ "$i" = 1 ]]; then
        offset=8
        until [[ -s october-check-replay/$(python3 -c "import json;print(json.loads(open(\"october-check-states.jsonl\").readline())[\"sha\"])").result.json ]]; do sleep 30; done
    fi
    timeout 11500 python3 -u replay.py "frontend-target-$i.jsonl" "frontend-repair-targeted-$i" --sampled-only --offset "$offset" --worktrees 1 --jest-workers 3 > "frontend-target-$i.log" 2>&1 & jobs+=("$!")
done
(
    until [[ $(find random-replay -name "*.result.json" | wc -l) = $(wc -l < random-recent.jsonl) ]]; do sleep 30; done
    timeout 11500 python3 -u replay.py frontend-repair-parents.jsonl frontend-repair-full --offset 17 --worktrees 4 --jest-workers 5 > frontend-repair-full.log 2>&1
) & jobs+=("$!")
status=0
for id in "${jobs[@]}"; do wait "$id" || status=1; done
exit "$status"
REMOTE

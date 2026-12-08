#!/usr/bin/env bash
# Continue on the same campaign worktrees after the preceding manifest has finished.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
night=.agents/runtime/tsel/data/night
batch=${1:?first or rest}
case "$batch" in first|rest);; *) exit 2;; esac
python3 - "$night" "$batch" <<'PY'
import json,pathlib,sys
n=pathlib.Path(sys.argv[1]);batch=sys.argv[2]
rows=list(map(json.loads,(n/("repair-followon-"+batch+"-parents.jsonl")).open()))
for part in range(3):
    (n/f"followon-{batch}-{part}.jsonl").write_text("".join(json.dumps(r)+"\n" for r in rows[part::3]))
PY
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" run_followon_replay.sh -C "$PWD/$night" followon-"$batch"-{0,1,2}.jsonl | "${remote[@]}" 'cd ~/night && tar xzf -'
"${remote[@]}" "cd ~/night && python3 - '$batch'" <<'PY'
import json,pathlib,subprocess,sys
rows=[r for p in pathlib.Path('.').glob('followon-'+sys.argv[1]+'-*.jsonl') for r in map(json.loads,p.open())]
ids=sorted({int(r['pr']) for r in rows})
if ids:
    subprocess.run(['git','-C',str(pathlib.Path.home()/'ph'),'fetch','--no-tags','--no-write-fetch-head','origin',
                    *[f'refs/pull/{i}/head:refs/tsel/followon/{i}' for i in ids]],check=True,timeout=600)
PY
"${remote[@]}" "cd ~/night && timeout 13600 bash run_followon_replay.sh $batch"

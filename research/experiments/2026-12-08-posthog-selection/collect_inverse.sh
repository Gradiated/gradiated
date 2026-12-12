#!/usr/bin/env bash
# Snapshot verified inverse edits and add only measured file pairs to the earlier training folds.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel
data="$root/data"; night="$data/night"; source_dir="$night/reverse-fixes"
stage="${1:?stage required}"
[[ "$stage" =~ ^[a-z0-9-]+$ ]]
out="$source_dir/stages/$stage"
mkdir -p "$source_dir/features" "$out/pairs"
export OPENBLAS_NUM_THREADS=1
py="$root/.venv/bin/python"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
(
    flock 9
    "${remote[@]}" 'cd ~/night && PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 timeout 2200 ~/allfiles/.venv/bin/python cli/code/inverse_features.py ~/ph reverse-fixes/results reverse-fixes/features cli/code'
    "${remote[@]}" 'cd ~/night/reverse-fixes/features && tar czf - pairs measured.json' | tar xzf - -C "$source_dir/features"
    python3 "$code/inverse_identity.py" "$data" "$source_dir/states.jsonl" "$source_dir"
    "$py" - "$source_dir" "$out" <<'PY'
from pathlib import Path
import collections,json,os,sys
import numpy as np
root,out=map(Path,sys.argv[1:])
qualified=json.loads((root/"qualified.json").read_text())
records=json.loads((root/"features/measured.json").read_text())
audit=collections.Counter()
for r in records:
    if not qualified.get(str(r["pr"])): audit["identity_excluded"]+=1; continue
    f=root/"features/pairs"/(r["sha"]+".npz")
    if not f.is_file(): audit["missing_features"]+=1;continue
    dest=out/"pairs"/f.name
    if not dest.exists(): os.link(f,dest)
    with np.load(f) as a:
        assert int(a["pr"])==r["pr"] and str(a["day"])<"2026-09-01"
        audit["changes"]+=1;audit["positive_pairs"]+=int(a["y"].sum());audit["passing_pairs"]+=int((~a["y"]).sum())
        if str(a["day"])<"2026-06-01": audit["pre_june_changes"]+=1
(out/"audit.json").write_text(json.dumps(audit,indent=2))
print(audit,flush=True)
PY
) 9>"$source_dir/collect.lock"
if ! compgen -G "$out/pairs/*.npz" >/dev/null; then exit 0; fi
for weight in 0.25 1.0; do
    for target in temporal full; do
        if [[ "$target" == temporal ]]; then d="$night/temporal"; else d="$data"; fi
        result="$out/$target-$weight"
        if [[ -s "$result/metrics.json" ]]; then continue; fi
        timeout 3600 "$py" "$code/graph_bagging.py" "$d" "$result" --extra-pairs "$out/pairs" --extra-weight "$weight"
    done
done

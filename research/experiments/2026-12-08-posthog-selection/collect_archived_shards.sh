#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel;data="$root/data";n="$data/night";a="$n/archived-shards";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
end=$((SECONDS+1500))
until [[ -s "$a/frame.json" ]]; do (( SECONDS<end )) || exit 1;sleep 10;done
[[ -s "$a/states.jsonl" ]] || exit 0
timeout 1200 python3 "$code/archived_shard_bases.py" "$root/posthog" "$a/states.jsonl" "$a/bases.jsonl"
[[ -s "$a/bases.jsonl" ]] || exit 0
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
tar czf - -C "$code" shard_supervision.py archived_shard_reconstruct.py | "${remote[@]}" 'cd ~/night/cli/code && tar xzf -'
cat "$a/bases.jsonl" | "${remote[@]}" 'mkdir -p ~/night/archived-shards && cat > ~/night/archived-shards/bases.jsonl'
"${remote[@]}" 'cd ~/night && bash -s' <<'REMOTE'
set -eu
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 GIT_NO_LAZY_FETCH=1
export PYTHONPATH="$HOME/night/cli/python:$HOME/night/dense/python"
p="$HOME/allfiles/.venv/bin/python"; a="$HOME/night/archived-shards";repo=/dev/shm/tsel-archive-objects.git
timeout 6300 "$p" cli/code/archived_shard_reconstruct.py "$a/bases.jsonl" "$a" "$repo" "$HOME/coverage-wt-may31" > "$a/enumerate.log" 2>&1
"$p" cli/code/compact_inputs.py "$repo" "$a/cases.json" "$a/inventories.jsonl" "$a/inputs" > "$a/compact.log" 2>&1
"$p" cli/code/cached_dependency.py "$repo" "$a" "$a/dependencies" /dev/shm/tsel-archive-imports.sqlite > "$a/dependency.log" 2>&1
"$p" - <<'PY'
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import sys
a=Path("archived-shards");sys.path.insert(0,"cli/code");from portable import cache_one
dest=a/"lexical";dest.mkdir(exist_ok=True)
with ProcessPoolExecutor(4) as pool:list(pool.map(cache_one,[(p,dest/(p.name.split(".")[0]+".npz")) for p in (a/"inputs").glob("*.json.gz")]))
PY
REMOTE
"${remote[@]}" 'cd ~/night/archived-shards && tar czf - reconstruction.json cases.json shards.json dependencies lexical' | tar xzf - -C "$a"
combined="$n/combined-shards"
"$py" - "$n" "$combined" <<'PY'
from pathlib import Path
import json,sys
n,out=map(Path,sys.argv[1:]);out.mkdir(exist_ok=True)
rows=[];shards={}
for name in ("weak-shards","archived-shards"):
    root=n/name;q=json.loads((root/"cases.json").read_text());rows+=q
    shards.update(json.loads((root/"shards.json").read_text()))
    for kind in ("lexical","dependencies"):
        dest=out/kind;dest.mkdir(exist_ok=True)
        for c in q:
            p=root/kind/(c["sha"]+".npz");assert p.is_file()
            if not (dest/p.name).exists():(dest/p.name).symlink_to(p.resolve())
assert len(rows)==len(shards)==len({r["pr"] for r in rows})==len({r["branch"] for r in rows})
(out/"cases.json").write_text(json.dumps(rows));(out/"shards.json").write_text(json.dumps(shards))
PY
pids=()
for d in "$data" "$n/temporal"; do
    timeout 2400 "$py" "$code/shard_partial_ranker.py" "$d" "$combined" "$d/night/archived-shard-partial-ranker" > "$d/night/archived-shard-partial.log" 2>&1 & pids+=("$!")
done
for id in "${pids[@]}"; do wait "$id"; done

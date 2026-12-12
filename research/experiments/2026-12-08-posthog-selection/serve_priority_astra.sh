#!/usr/bin/env bash
# Feed only opaque SHA IDs and ordinary pre-CI inputs into the fixed inference harness.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel
data="$root/data";n="$data/night";f="$n/fresh-v2";queue="$f/priority-inputs"
export TSEL_GATE_STATE="$n/astra-transport"
mkdir -p "$queue"
while (( $(date -u +%s) < $(date -u -d '2026-12-08 06:53:00Z' +%s) )); do
    python3 - "$n" "$queue" <<'PY'
import datetime as dt,json,pathlib,sys
n,q=map(pathlib.Path,sys.argv[1:]);f=n/"fresh-v2";now=dt.datetime.now(dt.timezone.utc)
for old in q.glob("*.json.gz"):old.unlink()
seen=set()
for panel,hour,minute in [("initial",4,0),("followon",5,45)]:
    path=n/("priority-"+panel+".json")
    if now<dt.datetime(2026,12,8,hour,minute,tzinfo=dt.timezone.utc) or not path.exists():continue
    for sha in json.loads(path.read_text()):
        assert len(sha)==40 and all(c in "0123456789abcdef" for c in sha)
        if sha in seen or (f/"astra-shard"/(sha+".json")).is_file():continue
        src=f/"inputs"/(sha+".json.gz")
        if not src.is_file():continue
        # The tail worker uses the same first priority. This queue works from the other end.
        seen.add(sha)
for sha in list(sorted(seen,reverse=True))[:3]:
    src=f/"inputs"/(sha+".json.gz");(q/src.name).symlink_to(src.resolve())
PY
    if ! compgen -G "$queue/*.json.gz" >/dev/null; then sleep 40; continue; fi
    # Isolate output and per-shard temporary files from all other processes.
    for arm in path code shard; do
        case "$arm" in
            path) script=astra_baseline.py; local="$f/priority-path"; final="$f/astra"; args=("$queue" "$local" --workers 2);;
            code) script=astra_baseline.py; local="$f/priority-code"; final="$f/astra-code"; args=("$queue" "$local" --refine-from "$f/astra" --workers 2);;
            shard) script=astra_sharded.py; local="$f/priority-shard"; final="$f/astra-shard"; args=("$queue" "$f/astra" "$local" --workers 3);;
        esac
        mkdir -p "$local"
        for input in "$queue"/*.json.gz; do
            name=${input##*/}; name=${name%.gz}
            if [[ -s "$final/$name" ]]; then ln "$final/$name" "$local/$name" 2>/dev/null || true; fi
        done
        timeout 1500 python3 -u "$code/run_astra.py" "$code/$script" "${args[@]}" || true
        for answer in "$local"/*.json; do
            if [[ -s "$answer" ]]; then ln "$answer" "$final/${answer##*/}" 2>/dev/null || true; fi
        done
    done
    sleep 5
done

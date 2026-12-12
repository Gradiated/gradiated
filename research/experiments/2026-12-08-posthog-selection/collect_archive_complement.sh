#!/usr/bin/env bash
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection;root=.agents/runtime/tsel;data="$root/data";n="$data/night";py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1
comp="$n/archived-complement";orig="$n/archive-recovery-check/merged";all="$n/archived-combined"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
cut=$(date -u -d '2026-12-08 06:12Z' +%s)
until [[ $(find "$comp/assertion-results" -name '*.json' 2>/dev/null | wc -l) = 34 ]];do
    if (( $(date +%s)>cut ));then
        "${remote[@]}" 'cd ~/night/archived-complement && tar czf - assertion-results' | tar xzf - -C "$comp"
        break
    fi
    sleep 25
done
mkdir -p "$all/archive/assertion-results"
for family in dependencies lexical;do
    ln -sfn "$(realpath "$n/archived-shards/$family")" "$comp/$family"
    ln -sfn "$(realpath "$n/archived-shards/$family")" "$all/archive/$family"
done
cat "$orig/assertions.jsonl" "$comp/assertions.jsonl" > "$all/archive/assertions.jsonl"
"$py" - "$orig" "$comp" "$all/archive" <<'PY'
from pathlib import Path
import json,sys
orig,comp,both=map(Path,sys.argv[1:])
rows=list(map(json.loads,(both/"assertions.jsonl").open()))
assert len({r["sha"] for r in rows})==len(rows)==len({r["pr"] for r in rows})==98
for src in (orig,comp):
    for p in (src/"assertion-results").glob("*.json"):
        (both/"assertion-results"/p.name).symlink_to(p.resolve())
PY
"$py" "$code/archived_assertion_features.py" "$comp" "$comp/verified"
"$py" "$code/archived_assertion_features.py" "$all/archive" "$all/verified"
if (( $(jq '.counts.positive_changes // 0' "$comp/verified/audit.json") == 0 ));then exit 0;fi
for h in temporal full;do
    d="$data";if [[ "$h" = temporal ]];then d="$n/temporal";fi
    timeout 1200 "$py" "$code/graph_bagging.py" "$d" "$all/$h" --extra-source archived-ci --extra-pairs "$all/verified/pairs" --extra-weight .25 > "$all/$h.log" 2>&1 &
done
bash "$code/fit_observed_archive.sh" "$all/verified" extended-ci > "$all/encoder.log" 2>&1
wait

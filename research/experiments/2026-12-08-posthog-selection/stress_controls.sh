#!/usr/bin/env bash
# Sync only blind records and give released primary confirmation calls first priority.
set -euo pipefail
code=research/experiments/2026-12-08-posthog-selection
root=.agents/runtime/tsel; n="$root/data/night"; s="$n/inverse-stress"; py="$root/.venv/bin/python"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TSEL_GATE_STATE="$n/astra-transport"
remote=(tools/gradctl/gradctl compute ssh --provider nebius tsel-exec-js6 --)
deadline=$(date -u -d '2026-12-08 06:47Z' +%s)
mkdir -p "$s"/{ready,astra,astra-code,coverage-astra,structural,dependency_tree}
mode=$1
while (( $(date +%s)<deadline )); do
    case "$mode" in
        sync)
            pending=$(mktemp -d "$s/incoming-XXXXXX")
            if "${remote[@]}" 'cd ~/night/inverse-stress && find inputs dependencies coverage changes portfolio-replay portfolio-focused -type f \( -name "*.json.gz" -o -name "*.npz" -o -name cases.json -o -path "portfolio-replay/*.json" -o -path "portfolio-focused/*.json" \) -print0 2>/dev/null | tar --null -T - -czf -' | tar xzf - -C "$pending"; then
                cp -aln "$pending"/. "$s"/
            fi
            rm -r -- "$pending"
            for f in "$s"/inputs/*.json.gz; do
                [[ -e "$f" ]] || continue
                name=${f##*/}; sha=${name%%.*}
                if [[ -s "$s/dependencies/$sha.npz" && -s "$s/coverage/$sha.npz" ]]; then ln -sfn "../inputs/$name" "$s/ready/$name"; fi
            done
            "$py" "$code/score_tree.py" "$s/ready" "$s/dependencies" "$code/dependency_tree.txt" "$s/dependency_tree-control"
            "$py" "$code/coverage_reference.py" "$s/ready" "$s/dependencies" "$s/coverage" "$s/astra-code" "$s/coverage-astra"
            "$py" "$code/coverage_reference.py" "$s/ready" "$s/dependencies" "$s/coverage" "$s/astra-code" "$s/structural-control" --structural-only
            ;;
        focused)
            "${remote[@]}" 'cd ~/night && CUDA_VISIBLE_DEVICES=2 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 PYTHONPATH=$HOME/night/cli/python:$HOME/night/dense/python timeout 4200 ~/allfiles/.venv/bin/python -u cli/code/score_prepared_stress.py ~/ph inverse-stress cli/code cli/weights dense/models/nomic >> inverse-stress/focused.log 2>&1' || true
            ;;
        astra)
            if python3 - "$n" <<'PY'
import json,pathlib,sys
n=pathlib.Path(sys.argv[1])
pending=set()
for k in ("initial","followon"):
    p=n/("priority-"+k+".json")
    if p.exists():pending.update(json.loads(p.read_text()))
sys.exit(any(not (n/"fresh-v2/astra-shard"/(s+".json")).exists() for s in pending))
PY
            then
                # One commit per iteration so pending real-replay work can preempt this arm.
                for head in "$s"/ready/*.json.gz; do
                    [[ -e "$head" ]] || break
                    name=${head##*/}; name=${name%.gz}
                    [[ ! -s "$s/astra-code/$name" ]] || continue
                    q=$(mktemp -d "$s/query-XXXXXX")
                    ln -s "$(realpath "$head")" "$q/${head##*/}"
                    timeout 420 python3 "$code/run_astra.py" "$code/astra_baseline.py" "$q" "$s/astra" --workers 1 || true
                    timeout 420 python3 "$code/run_astra.py" "$code/astra_baseline.py" "$q" "$s/astra-code" --refine-from "$s/astra" --workers 1 || true
                    rm -r -- "$q"
                    break
                done
            fi
            ;;
        *) exit 2;;
    esac
    sleep 45
done

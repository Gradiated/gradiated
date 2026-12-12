#!/usr/bin/env bash
set -euo pipefail
name="${1:?snapshot name required}"
for tick in $(seq 1 200); do
    if grep -q '^completed coverage files' "coverage-$name.log"; then break; fi
    sleep 30
done
grep -q '^completed coverage files' "coverage-$name.log"
exec timeout 7200 python3 -u suite_costs.py "$name"

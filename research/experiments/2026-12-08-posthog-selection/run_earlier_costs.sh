#!/usr/bin/env bash
# Start after each fixed worktree's coverage job has finished.
set -euo pipefail
track=$1
case "$track" in
    0) set -- may31 jul31 sep30;;
    1) set -- jun30 aug31;;
    *) exit 2;;
esac
for name; do
    end=$((SECONDS+8100))
    until grep -q '^completed line coverage' "lines-$name.log"; do
        if (( SECONDS > end )); then exit 2; fi
        sleep 25
    done
    timeout 7200 python3 -u suite_costs.py "$name" > "costs-$name.log" 2>&1
done

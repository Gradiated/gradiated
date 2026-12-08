#!/usr/bin/env bash
# Timing writes the final JSON only after the final Jest process exits.
set -euo pipefail
name=$1
case "$name" in may31|jun30|jul31|aug31) ;; *) exit 2;; esac
end=$((SECONDS+8100))
required=$(python3 -c 'import json,sys; print(2*((len(json.load(open(sys.argv[1]))["paths"])+99)//100))' "coverage/$name/inventory.json")
while (( SECONDS < end )); do
    n=$(find "test-costs/$name" -name '[01]-*.json' 2>/dev/null | wc -l) || true
    if [[ "$n" = "$required" ]] && grep -q '^completed line coverage' "lines-$name.log"; then break; fi
    sleep 25
done
[[ "$n" = "$required" ]]
exec timeout --kill-after=480 7200 python3 -u mutation_driver.py "$name"

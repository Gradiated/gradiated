"""Summarize edited-diff variants, the blind qualification and subsequent diagnostic replays."""
import argparse
import json
from pathlib import Path

import numpy as np

from compare import measure
from fresh_report import permutation


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--stacked", type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    report = {"budget_percent": [1, 5, 10], "training_parameters_base": 137174016,
              "promotion": "Strictly more than 61 September catches at 1%, with at least 71 at 5%.",
              "frozen_after_openings": ["initial", "followon", "package"], "models": {}}
    historical = read(args.data / "resume/allfiles/cases.json")
    folders = {"astra_all_file": n / "astra-shard-module-retro",
               "focused": n / "portfolio-failure-focused/retro", "diff-edits": n / "portfolio-diff-edits/retro",
               "diff-sides": n / "portfolio-diff-sides/retro"}
    comparative, counts = measure(historical, folders)
    for name in ("focused", "diff-edits", "diff-sides"):
        values = (counts[name] > 0).astype(int) - (counts["astra_all_file"] > 0).astype(int)
        comparative["metrics"][name].update(only_model=(values > 0).sum(axis=0).tolist(),
            only_astra=(values < 0).sum(axis=0).tolist(),
            paired_permutation_p=permutation(values, [{"pr": c["branch"]} for c in historical]))
    report["retrospective"] = comparative
    for model in ("failure-focused", "diff-edits", "diff-sides"):
        dest = report["models"][model] = {}
        for phase, base, horizon in (("dev", n / "temporal/night", "temporal"), ("retro", n, "full")):
            dest[horizon] = read(base / ("portfolio-" + model) / "metrics.json")["results"][phase]
            epoch = read(base / ("query-eval-" + model) / "decision.json")["selected"][0]
            raw = n / "remote/hard-queries" / (horizon + "-" + model) / "fold--1" / f"epoch-{epoch}" / phase
            num = []
            for f in raw.glob("*.npz"):
                with np.load(f) as x:
                    if "query_windows" in x:
                        num.append(int(x["query_windows"]))
            if num:
                assert len(num) == dest[horizon]["changes"]
                dest[horizon]["query_windows"] = dict(total=sum(num), median=float(np.median(num)))
    prior = n / "qualified-diff-audit"
    report["previously_opened_diagnostics"] = {"unique_ci": read(prior / "ci.json")}
    for phase in ("initial", "followon"):
        groups = read(prior / (phase + ".json"))
        report["previously_opened_diagnostics"][phase] = {
            k: dict(planned=v["planned"], completed=v["completed_changes"], eligible=v["eligible"], paired=v["paired"],
                    metrics={m: {x: vals[x] for x in ("caught", "files")} for m, vals in v["metrics"].items()})
            for k, v in groups.items() if v["paired"]}
    cli = read(n / "diff-cli-compare.json")
    report["cli_reproduction"] = dict(sample="Two historical PRs scored from the Git revisions with a prewarmed document/parser cache.",
        ordered_at_one=cli["one_percent_identical_order"], rows=cli["rows"])
    if args.stacked:
        stack = read(args.stacked)
        group = stack["cohorts"]["stacked"]
        report["separately_registered_stack"] = dict(flow=group["flow"], comparison=group["qualified_challengers"]["diff-edits"],
            interpretation=stack["interpretation"])
    args.out.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()

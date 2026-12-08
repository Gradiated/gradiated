"""Summarize sample attrition, matched scores and uncertainty at the final observation time."""
import argparse
import json
from pathlib import Path


def load(path):
    return json.loads(path.read_bytes())


def compact(group):
    fields = ("planned", "completed_changes", "completed_prs", "reported_attempts", "eligible", "eligible_prs",
              "eligible_known_failing_files", "paired", "paired_prs", "zero_confirmed", "over_five_confirmed",
              "eligible_without_blind_inventory", "exclusions", "eligible_zero_other", "paired_reference",
              "paired_predictions_already_committed", "only_primary", "only_astra", "paired_pr_permutation_p")
    result = {k: group[k] for k in fields if k in group}
    result["metrics"] = {m: {k: v[k] for k in ("caught", "files", "difference_95pp") if k in v}
                         for m, v in group.get("metrics", {}).items()}
    result["all_available_by_method"] = group.get("all_available_by_method", {})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("initial", "followon", "challenger", "out"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    report = dict(budgets_percent=[1, 5, 10], unit="A caught change has at least one confirmed unedited failing file within the run budget.",
                  initial_ci_distinct=load(args.initial / "ci-unique-paired.json"))
    for name, folder in (("initial", args.initial), ("followon", args.followon)):
        result = {"as_of": load(folder / "as-of.json")["collected_at"]}
        for model in ("primary", "astra-shard", "ref-module-astra", "astra-code", "retrospective-challenger", "cpu-control",
                      "earlier-tree", "primary-strict", "one-head-per-pr", "newly-created"):
            result[model] = {k: compact(g) for k, g in load(folder / (model + ".json")).items()}
        report[name] = result
    report["trace_challenger_followon"] = {}
    for model in ("astra-shard-module", "ref-module-astra", "portfolio-failure-focused"):
        report["trace_challenger_followon"][model] = {k: compact(g) for k, g in load(args.challenger / (model + ".json")).items()}
    args.out.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()

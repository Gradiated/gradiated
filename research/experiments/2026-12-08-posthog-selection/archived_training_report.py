"""Summarize strictly observed archived supervision and its measured forward transfer."""
import argparse
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_bytes())


def graph_metrics(temporal, full):
    return {"september_80": read(temporal)["october"], "october_16": read(full)["october"],
            "november_december_66": read(full)["retrospective"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    n = args.night
    audits = {
        "original_first_64": n / "archived-observations/stages/0515/audit.json",
        "hogvm_first_64": n / "archived-rebuilt/0525/audit.json",
        "hogvm_remaining_34": n / "archived-complement/verified/audit.json",
        "hogvm_combined_98": n / "archived-combined/verified/audit.json",
        "hogvm_quill_combined_98": n / "archived-quill/verified/audit.json",
    }
    sources = {"original_first_64": audits["original_first_64"].parent,
               "hogvm_first_64": audits["hogvm_first_64"].parent,
               "hogvm_combined_98": n / "archived-combined",
               "hogvm_quill_combined_98": n / "archived-quill"}
    graph = {"no_extra_labels": graph_metrics(n / "temporal/night/graph-bag/metrics.json", n / "graph-bag/metrics.json")}
    counts = {name: read(path)["counts"] for name, path in audits.items() if path.is_file()}
    for name, folder in sources.items():
        temporal = folder / "temporal/metrics.json"
        full = folder / "full/metrics.json"
        if temporal.is_file() and full.is_file():
            graph[name] = graph_metrics(temporal, full)
    learned = {}
    for model in ("failure-focused", "rebuilt-ci", "extended-ci", "archive-mix-1", "archive-mix-3", "quill-ci"):
        periods = {}
        for label, root, phase in (("september_80", n / "temporal/night", "dev"),
                                   ("october_16", n, "dev"), ("november_december_66", n, "retro")):
            ensemble = root / ("portfolio-" + model) / "metrics.json"
            encoder = root / ("query-eval-" + model) / "metrics.json"
            if ensemble.is_file() and encoder.is_file():
                periods[label] = {"portfolio": read(ensemble)["results"][phase],
                                  "encoder": read(encoder)["results"][phase]["standalone"]}
        if periods:
            learned[model] = periods
    verified = {}
    for model in ("rebuilt-ci", "extended-ci", "quill-ci"):
        path = n / "remote" / (model + "-encoder") / "counts.json"
        if path.is_file():
            verified[model] = read(path)
    result = dict(frame="Ninety-eight April–May PRs with a mapped failed shard and a disjoint passing shard; sampled paths include up to 28 unchanged suites per change.",
                  ground_truth="A positive failed twice at the head and passed at the merge base. A negative passed at the head. Error, missing and inconclusive statuses produce no training labels. Adapters train on a PR only when it has both a positive and an observed passing file.",
                  budgets_percent=[1, 5, 10], observed=counts, neural_training_pairs=verified, structural_ensembles=graph,
                  trained_encoders=learned, advancement="Strictly more than 61 catches at 1% in September and at least 71 at 5%. The historical 66-change result is descriptive.")
    args.out.write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    main()

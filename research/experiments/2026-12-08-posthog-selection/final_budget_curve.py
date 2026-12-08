"""Measure and plot matched file budgets for the historical and independent CI samples."""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

from operating_curve import curve


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("data", "initial", "out", "chart"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    hist = read(args.data / "resume/allfiles/cases.json")
    fresh = n / "fresh-v2"
    panel = read(args.initial / "primary.json")
    rows = {r["sha"]: r for group in ("ci_full", "ci_forward_reserve", "october_checks", "october_replication")
            for r in panel[group].get("per_change", [])}
    ci = [dict(sha=s, gold=r["gold"], n_universe_run=r["n"]) for s, r in sorted(rows.items())]
    cases = {"retrospective": hist, "independent_ci": ci}
    folders = {"retrospective": {"frozen_137m": n / "portfolio-failure-focused/retro", "all_file_astra": n / "astra-shard-module-retro",
               "edited_line_137m": n / "portfolio-diff-edits/retro"},
               "independent_ci": {"frozen_137m": fresh / "portfolio-failure-focused/fresh", "all_file_astra": fresh / "astra-shard-module"}}
    results = {scope: {model: curve(cases[scope], location) for model, location in methods.items()}
               for scope, methods in folders.items()}
    for scope, models in results.items():
        for model, measures in models.items():
            measures["points"] = [p for p in measures["points"] if p["percent"] <= 10]
            if scope == "independent_ci":
                key = "portfolio-failure-focused" if model == "frozen_137m" else "astra-shard-module"
                expected = read(args.initial / "ci-unique-paired.json")["methods"][key]["caught"]
                assert [v["caught"] for v in measures["points"] if v["percent"] in (1, 5, 10)] == expected
    args.out.write_text(json.dumps(results, indent=2) + "\n")
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.4), layout="constrained")
    colors = {"frozen_137m": "#166455", "all_file_astra": "#725292", "edited_line_137m": "#9d4418"}
    names = {"frozen_137m": "Frozen 137M", "all_file_astra": "All-file Astra", "edited_line_137m": "Edited-line 137M"}
    for ax, (scope, methods) in zip(axes, results.items(), strict=True):
        for model, item in methods.items():
            pts = item["points"]
            ax.plot([v["percent"] for v in pts], [v["caught"] for v in pts], linewidth=1.8, markersize=3,
                    marker="o", linestyle="--" if model == "edited_line_137m" else "-", color=colors[model], label=names[model])
        ax.set(xscale="log", xlabel="Share of all eligible Jest files (%)", ylim=(0, len(cases[scope]) * 1.035),
               title=("Retrospective · 66 failing changes" if scope == "retrospective" else "Held-out CI · 18 failing changes"))
        ax.set_yticks([0, 10, 20, 30, 40, 50, 60, 66] if scope == "retrospective" else [0, 3, 6, 9, 12, 15, 18])
        ax.set_xticks([.05, .1, .25, .5, 1, 2, 5, 10], ["0.05", "0.1", "0.25", "0.5", "1", "2", "5", "10"])
        ax.spines[["top", "right"]].set_visible(False)
        ax.grid(axis="y", alpha=.22)
        ax.axvline(1, color="#666666", alpha=.35, linewidth=1)
    axes[0].set_ylabel("Changes with a failing file selected")
    fig.legend(*axes[0].get_legend_handles_labels(), loc="outside lower center", ncol=3, frameon=False)
    fig.savefig(args.chart, dpi=160)
    plt.close(fig)


if __name__ == "__main__":
    main()

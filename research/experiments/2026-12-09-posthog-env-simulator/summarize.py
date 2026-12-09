"""Print the comparison summary from a train.py run directory (results.json, stats.json, metrics.jsonl).

Usage: python summarize.py .agents/runtime/learning-env/run2
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path


def main() -> None:
    run = Path(sys.argv[1])
    res = json.loads((run / "results.json").read_text())
    st = res["stats"]
    r = st["render"]
    print("## Dataset")
    for split in ("train", "eval"):
        s, rr = st[split], r[split]
        masked = rr.get("masked_truncated_tokens", 0) + rr.get("masked_seqcut_tokens", 0)
        print(f"- {split}: {s['convs']} convs, {s['unique_users_teams']} teams, {s['total_tokens']:,} tokens, "
              f"{s['supervised_tokens']:,} supervised ({100 * s['supervised_frac']:.1f}%), "
              f"{rr.get('masked_truncated_turns', 0) + rr.get('masked_seqcut_turns', 0)} turns / "
              f"{100 * masked / rr['supervisable_tokens']:.2f}% of assistant tokens masked as truncated")
    evals = res["evals"]
    best = min(evals, key=lambda e: e["eval/nll"])
    print("\n## Eval curve")
    print("| step | epoch | eval/nll | eval/ppl |\n|---|---|---|---|")
    for e in evals:
        print(f"| {e['step']} | {e.get('epoch', 0):.2f} | {e['eval/nll']:.4f} | {e['eval/ppl']:.3f} |")
    print(f"\nbest: step {best['step']} nll {best['eval/nll']:.4f} ppl {best['eval/ppl']:.3f}; usage {res.get('usage')}")
    print("\n## Per-tool held-out PPL (step 0 -> best)")
    print("| tool | category | step-0 PPL | best PPL | final PPL |\n|---|---|---|---|---|")
    e0, eF = evals[0], evals[-1]
    tools = [k[len("eval_tool/"):-len("_ppl")] for k in e0 if k.startswith("eval_tool/") and k.endswith("_ppl")]
    sys.path.insert(0, str(Path(__file__).parent))
    from train import category  # noqa: E402
    for t in tools:
        k = f"eval_tool/{t}_ppl"
        print(f"| {t} | {category(t)} | {e0[k]:.3f} | {best.get(k, math.nan):.3f} | {eF.get(k, math.nan):.3f} |")
    for cat in ("state_ack", "lookup", "open_ended"):
        k = f"eval_cat/{cat}_ppl"
        if k in e0:
            print(f"| _{cat}_ | | {e0[k]:.3f} | {best[k]:.3f} | {eF[k]:.3f} |")
    print("\n## Greedy generation (temperature 0, max_tokens 384)")
    print("| metric | step 0 | final |\n|---|---|---|")
    for k in ("eval_gen/valid_json_rate", "eval_gen/key_jaccard", "eval_gen/exact_match_rate", "eval_gen/n", "eval_gen/n_json"):
        print(f"| {k} | {res['gen']['step0'].get(k)} | {res['gen'].get('final', {}).get(k)} |")
    print("\n## Closed-loop state consistency")
    for tag, rows in res.get("closed_loop", {}).items():
        by = {}
        for row in rows:
            by.setdefault(row["check"], []).append(row["pass"])
        print(f"- {tag}: " + ", ".join(f"{c} {sum(v)}/{len(v)}" for c, v in by.items()))
    print(f"\nartifact: {res.get('artifact')}; best checkpoint: {res.get('best')}")


if __name__ == "__main__":
    main()

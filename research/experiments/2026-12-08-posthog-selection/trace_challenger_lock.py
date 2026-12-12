"""Freeze the execution-context challenger against the independent second natural panel."""
import argparse
import datetime as dt
import json
from pathlib import Path

from freeze_campaign import digest, encode, predict_dir


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    now = dt.datetime.now(dt.timezone.utc)
    if now >= dt.datetime(2026, 12, 8, 5, 20, tzinfo=dt.timezone.utc):
        parser.error("The secondary candidate deadline has passed")
    n = args.night
    fresh = n / "fresh-v2"
    original = n / "finalist-lock"
    policy = n / "trace-policy"
    source = Path(__file__).resolve().parent
    original_lock = json.loads((original / "lock.json").read_text())
    panel = json.loads((original / "followon.json").read_text())
    assert digest(original / "followon.json") == original_lock["panels"]["followon"]
    followon = {r["sha"] for rows in panel["cohorts"].values() for r in rows}
    initial = json.loads((original / "initial.json").read_text())
    assert not set(initial["audit"]) & set(panel["audit"])
    assert not (n / "opened-followon").exists()
    decision = json.loads((policy / "decision.json").read_text())
    assert decision["initial_label_source_sha256"] == digest(n / "initial-at-freeze/ref-module-astra.json")
    methods = ["trace-challenger", original_lock["primary_candidate"], original_lock["reference"], "ref-module-astra"]
    inputs = {s: digest(fresh / "inputs" / (s + ".json.gz")) for s in sorted(followon)
              if (fresh / "inputs" / (s + ".json.gz")).is_file()}
    predictions = {
        m: {p.stem: digest(p) for p in sorted(predict_dir(fresh, m).glob("*.json")) if p.stem in inputs}
        for m in methods
    }
    assert set(predictions[methods[0]]) == set(predictions[methods[1]]) and predictions[methods[0]]
    args.out.mkdir(parents=True, exist_ok=False)
    (args.out / "predictions.json").write_bytes(encode(dict(inputs=inputs, predictions=predictions)))
    snapshot = n / "trace-retrieval"
    result = dict(locked_at=now.isoformat(), decision=decision, original_lock_sha256=digest(original / "lock.json"),
                  followon_sha256=digest(original / "followon.json"), registered_heads=len(followon),
                  registered_prs=len(panel["audit"]), scored_inputs=len(inputs),
                  method_counts={m:len(v) for m,v in predictions.items()}, primary_comparator=methods[2],
                  alternate_comparators=[methods[1], methods[3]], predictions_sha256=digest(args.out / "predictions.json"),
                  policy_metrics_sha256=digest(policy / "metrics.json"),
                  profile_inputs={p.name:digest(p) for p in [snapshot / "ids.json", snapshot / "corpus.sqlite",
                                                             *sorted((snapshot / "profiles").glob("*.gz"))]},
                  scripts={s:digest(source / s) for s in ("trace_retrieval_policy.py","trace_retrieval_inputs.py",
                          "trace_retrieval_corpus.py","trace_dense_score.py","trace_challenger_lock.py")},
                  interpretation="First release and September were used to select this secondary rule. Only the untouched follow-on panel is prospective for it.")
    (args.out / "lock.json").write_text(json.dumps(result, indent=2) + "\n")
    print(result["method_counts"])


if __name__ == "__main__":
    main()

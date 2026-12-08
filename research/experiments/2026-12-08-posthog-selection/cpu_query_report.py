"""Measure ranked-file agreement, change recall and latency for the resident CPU encoder."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.stats import rankdata

from graph_heuristic import score
from portfolio import orders, nested


def read(path):
    return json.loads(path.read_bytes())


def quantiles(rows, key):
    values = [r[key] for r in rows]
    return dict(median=float(np.median(values)), p95=float(np.percentile(values, 95)), maximum=max(values))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    night = args.data / "night"
    bench = night / "remote/cpu-benchmark"
    epoch, view, weight = read(night / "query-eval-failure-focused/decision.json")["selected"]
    assert view == "max"
    cfg = read(night / "portfolio-failure-focused/decision.json")
    specs = [cfg["prefix"], cfg["continuation"]]
    gpu = night / f"remote/hard-queries/full-failure-focused/fold--1/epoch-{epoch}/retro"
    timings = {p.parent.name:read(p) for p in sorted(bench.glob("*/timings.json"))}
    roots = {"gpu_reference": gpu, **{precision:bench / precision for precision in timings}}
    for precision in ("fp32","int8"):
        if precision in timings:
            continue
        replicas = sorted((night / "remote/cpu-replicas" / precision).glob("*/timings.json"))
        if len(replicas) != 4:
            continue
        runs = [read(p) for p in replicas]
        assert [r["partition"] for r in runs] == list(range(4)) and all(r["parts"]==4 for r in runs)
        shared = ("precision","parameters_before_quantization","worker_cpu_model","torch_version","quantized_engine",
                  "resident_document_versions","index_embedding_bytes")
        assert all(r[k]==runs[0][k] for r in runs for k in shared)
        t = {k:runs[0][k] for k in shared}
        for k in ("cores","model_load_seconds","index_load_seconds"):
            t[k] = [r[k] for r in runs]
        assert len({c for v in t["cores"] for c in v})==16
        by_sha = {}
        for group in ("first_pass","repeated_requests"):
            t[group] = [a for r in runs for a in r[group]]
            assert len({r["sha"] for r in t[group]}) == len(t[group])
        for path,r in zip(replicas,runs,strict=True):
            for item in r["first_pass"]:
                by_sha[item["sha"]] = path.parent
        timings[precision] = dict(t, placement="Four concurrent replicas on four disjoint logical CPUs each")
        roots[precision] = by_sha
    cases = read(args.data / "resume/allfiles/cases.json")
    reports = {key:[] for key in roots}
    for case in cases:
        sha = case["sha"]
        cpu = read(night / "mix-coverage-cpu/retro" / (sha + ".json"))
        bag = read(night / "graph-bag/retro-scores" / (sha + ".json"))
        with np.load(night / "dependencies" / (sha + ".npz")) as f:
            paths = f["paths"]
            diffusion = score(f["x"])["symbol_diffusion"]
        assert paths.tolist() == cpu["paths"] == bag["paths"]
        known = np.isin(paths, case["gold"])
        n = len(paths)
        limits = [max(1, int(n*b)) for b in (.01,.05,.10)]
        k = limits[0]
        anchor = read(night / "portfolio-failure-focused/retro" / (sha + ".json"))["paths"][:limits[-1]]
        for precision, source in roots.items():
            folder = source[sha] if isinstance(source, dict) else source
            with np.load(folder / (sha + ".npz")) as f:
                # Match the score dtype used by the frozen evaluator when resolving ties.
                arr = f["values"][:,1]
            assert len(arr) == n
            enc = (1-weight)/(k + rankdata(-np.asarray(bag["scores"]))) + weight/(k + rankdata(-arr))
            experts = np.column_stack((cpu["scores"], enc, diffusion))
            prefix, tail = orders(experts, sha, specs, full=True)
            selected = nested(prefix, tail, k)
            found = [int(known[selected[:limit]].sum()) for limit in limits]
            order = paths[selected[:limits[-1]]].tolist()
            if precision == "gpu_reference":
                assert order == anchor, f"GPU ranking reconstruction failed at {sha}"
            overlap = len(set(anchor[:k]).intersection(order[:k]))
            reports[precision].append(dict(sha=sha, found=found, slots=k, overlap=overlap,
                                           same_set=overlap==k, same_order=anchor[:k]==order[:k]))
    result = dict(changes=len(cases), known_failing_files=sum(len(c["gold"]) for c in cases),
                  budgets_percent=[1,5,10], adapter="137M failure-focused CodeRankEmbed query adapter",
                  scope="Resident frozen encoder on four logical CPUs. Includes reading and tokenizing the diff and scoring all cached test windows. Structural features, model or index loading, and running tests are separate.",
                  methods={})
    for precision, rows in reports.items():
        found = np.asarray([r["found"] for r in rows])
        val = dict(caught=(found>0).sum(axis=0).tolist(), files=found.sum(axis=0).tolist(),
                   top_one_percent_overlap=sum(r["overlap"] for r in rows)/sum(r["slots"] for r in rows),
                   identical_top_one_percent_sets=sum(r["same_set"] for r in rows),
                   identical_top_one_percent_orders=sum(r["same_order"] for r in rows))
        if precision in timings:
            t = timings[precision]
            assert {r["sha"] for r in t["first_pass"]} == {c["sha"] for c in cases}
            val.update({k:v for k,v in t.items() if k not in ("first_pass","repeated_requests")})
            for group in ("first_pass","repeated_requests"):
                val[group] = dict(requests=len(t[group]), seconds={key:quantiles(t[group],key) for key in
                                        ("total","read_and_tokenize","query_forward","all_file_comparison")})
        result["methods"][precision] = val
    args.out.write_text(json.dumps(result, indent=2)+"\n")


if __name__ == "__main__":
    main()

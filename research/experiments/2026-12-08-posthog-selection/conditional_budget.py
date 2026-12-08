"""Estimate conditional first-failure depth and share an exact fixed file budget within a batch."""
import argparse
import heapq
import json
from pathlib import Path
import zlib

import numpy as np
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

BUDGETS = (.01, .05)
MODELS = ("uniform", "population", "ridge-10", "ridge-100")
PENALTIES = (0., 1., 4.)


def cases(data, phase):
    night = data / "night"
    roots = {"train": night / "mining", "dev": data / "resume/qwen-ft/dev", "retro": data / "resume/allfiles"}
    result = []
    for case in json.loads((roots[phase] / "cases.json").read_text()):
        sha = case["sha"]
        def load(method):
            return json.loads((night / method / phase / (sha + ".json")).read_text())
        model = load("portfolio-failure-focused-full")
        cpu = load("mix-coverage-cpu")
        encoder = load("query-eval-failure-focused")
        paths = model["paths"]
        n = len(paths)
        assert paths == cpu["paths"] == encoder["paths"] and n == case["n_universe_run"]
        ties = np.random.default_rng(zlib.crc32(sha.encode())).random(n)
        def order(record):
            return np.lexsort((ties, -np.asarray(record["scores"])))
        c, e = order(cpu), order(encoder)
        src = case["src"]
        features = [np.log(n), np.log1p(len(src)), np.log1p(len({str(Path(p).parent) for p in src})),
                    np.mean([len(Path(p).parts) for p in src]) if src else 0.]
        for k in (3, 10, max(1, int(n*.01)), max(1, int(n*.05))):
            features.append(len(set(c[:k]) & set(e[:k])) / k)
        for record in (cpu, encoder):
            vals = -np.sort(-np.asarray(record["scores"]))
            high = max(1, int(n*.01))
            features.append(float((vals[0]-vals[high]) / max(float(vals[0]-vals[-1]), 1e-8)))
        ranks = np.flatnonzero(np.isin(np.asarray(paths)[order(model)], case["gold"])) + 1
        assert len(ranks) == len(case["gold"]) > 0
        result.append(dict(sha=sha, branch=case["branch"], n=n, x=features, ranks=ranks))
    return result


def estimate(train, held, model):
    target = np.log([r["ranks"][0] / r["n"] for r in train])
    if model == "population":
        return np.full(len(held), np.mean(target)), max(.4, float(target.std()))
    fit = make_pipeline(StandardScaler(), Ridge(alpha=float(model.split("-")[1])))
    x = np.asarray([r["x"] for r in train])
    fit.fit(x, target)
    mu = fit.predict(np.asarray([r["x"] for r in held]))
    sigma = max(.4, float(np.std(target-fit.predict(x))))
    return mu, sigma


def allocate(rows, budget, dist, penalty):
    sizes = np.asarray([r["n"] for r in rows])
    uniform = np.maximum(1, np.floor(budget*sizes).astype(int))
    if dist is None:
        return uniform
    mu, sigma = dist
    count = np.maximum(1, np.floor(uniform*.4).astype(int))
    ceiling = np.minimum(sizes, np.ceil(uniform*2.5).astype(int))
    def priority(i):
        # The next file's log-normal likelihood per slot, plus shrinkage toward equal percentages.
        rank = count[i] + .5
        z = (np.log(rank/sizes[i])-mu[i])/sigma
        return float(.5*z*z + np.log(rank) + penalty*np.log(rank/uniform[i])), i
    heap = [priority(i) for i in range(len(rows)) if count[i] < ceiling[i]]
    heapq.heapify(heap)
    for _ in range(int(uniform.sum()-count.sum())):
        _, i = heapq.heappop(heap)
        count[i] += 1
        if count[i] < ceiling[i]:
            heapq.heappush(heap, priority(i))
    assert count.sum() == uniform.sum() and np.all(count <= sizes)
    return count


def observe(rows, counts):
    hits = np.asarray([(r["ranks"] <= k).sum() for r, k in zip(rows, counts, strict=True)])
    return dict(caught=int((hits > 0).sum()), files=int(hits.sum()), selected=int(counts.sum()),
                percent_range=np.round(np.percentile([100*k/r["n"] for r,k in zip(rows,counts,strict=True)],[0,25,50,75,100]),3).tolist(),
                by_sha={r["sha"]: dict(selected=int(k), found=int(h)) for r,k,h in zip(rows,counts,hits,strict=True)})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    train = cases(args.data, "train")
    folds = json.loads((args.data / "night/choice/folds.json").read_text())
    for r in train:
        assert all(folds[r["sha"]] == folds[t["sha"]] for t in train if r["branch"] == t["branch"])
    specs = [("uniform", 0.)] + [(m,p) for m in MODELS[1:] for p in PENALTIES]
    report = {}
    for budget in BUDGETS:
        metrics = {s: np.zeros(2,dtype=int) for s in specs}
        for fold in sorted(set(folds.values())):
            earlier = [r for r in train if folds[r["sha"]] != fold]
            held = [r for r in train if folds[r["sha"]] == fold]
            if not held: continue
            for spec in specs:
                m, p = spec
                dist = None if m == "uniform" else estimate(earlier, held, m)
                obs = observe(held, allocate(held,budget,dist,p))
                metrics[spec] += [obs["caught"], obs["files"]]
        winner = max(specs,key=lambda s: (*metrics[s],s[0]=="uniform",s[1]))
        outcome = dict(training={str(k):v.tolist() for k,v in metrics.items()}, winner=winner, phases={})
        for phase in ("dev","retro"):
            rows = cases(args.data,phase)
            assert not ({r["branch"] for r in rows} & {r["branch"] for r in train})
            m,p = winner
            dist = None if m=="uniform" else estimate(train,rows,m)
            phase_result = {}
            for name,est,pen in [("uniform",None,0.),("chosen",dist,p),("population-at-same-penalty",estimate(train,rows,"population"),p)]:
                phase_result[name] = observe(rows, allocate(rows, budget, est, pen))
            assert phase_result["uniform"]["selected"] == phase_result["chosen"]["selected"]
            outcome["phases"][phase] = phase_result
        report[str(budget)] = outcome
    args.out.parent.mkdir(exist_ok=True,parents=True)
    args.out.write_text(json.dumps(report,indent=2)+"\n")
    for b,r in report.items():
        print(b,r["winner"],{phase:{k:(v["caught"],v["selected"]) for k,v in row.items()} for phase,row in r["phases"].items()})


if __name__ == "__main__":
    main()

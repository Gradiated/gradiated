"""Measure the costs of ranking whole historical Jest inventories at different cache boundaries."""
import argparse
import json
from pathlib import Path
import numpy as np


def distribution(values):
    return dict(observations=len(values),median=float(np.median(values)),p95=float(np.percentile(values,95)),total=float(np.sum(values)))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night";here=Path(__file__).parent
    records=json.loads((a.data/"resume/allfiles/cases.json").read_text())
    output={}
    for name in ("astra-nov","astra-code-nov","astra-shard-retro"):
        rows=[json.loads((n/name/(r["sha"]+".json")).read_text()) for r in records if (n/name/(r["sha"]+".json")).is_file()]
        assert rows and all(all("total_tokens" in u for u in row["usage"]) for row in rows)
        stats=dict(completed=len(rows),target=len(records),inventory_files=sum(r["n"] for r in rows),
                   duration_scope="serialized observed request durations for sharded harness, elapsed harness time for path/two-pass",
                   token_scope="successful responses with reported usage",
                   seconds=distribution([r["seconds"] for r in rows]),api_responses=distribution([len(r["usage"]) for r in rows]))
        for field in ("prompt_tokens","completion_tokens","total_tokens"):
            stats[field]=distribution([sum(u[field] for u in r["usage"]) for r in rows])
        stats["cached_prompt_tokens"]=distribution([sum((u.get("prompt_tokens_details") or {}).get("cached_tokens",0) for u in r["usage"]) for r in rows])
        output[name]=stats
    for name in ("replay-only","initialized","failure-focused","large-warm"):
        decision=n/("query-eval-"+name)/"decision.json"
        if not decision.is_file():continue
        epoch=json.loads(decision.read_text())["selected"][0]
        if name=="failure-focused":p=n/"remote/hard-queries/full-failure-focused"
        elif name=="large-warm":p=n/"remote/weak-large/full"
        else:p=n/"remote/query-adapters"/name
        rows=[]
        for c in records:
            with np.load(p/"fold--1"/f"epoch-{epoch}"/"retro"/(c["sha"]+".npz")) as fp:
                assert len(fp["values"])==c["n_universe_run"]
                rows.append([float(fp["seconds"]),int(fp["query_windows"])])
        output[name]=dict(changes=len(rows),test_file_pairs=sum(c["n_universe_run"] for c in records),
                          scope="B300, query windows tokenized, model loaded, full test-document vectors on GPU. Includes query forward passes, all-file comparisons and synchronous readback.",
                          seconds=distribution([r[0] for r in rows]),query_windows=distribution([r[1] for r in rows]))
    output["standalone_complete_GTE"]=json.loads((here/"gte_window_metrics.json").read_text())["results"]["retro"]["timing"]
    output["pointwise_Qwen_tuned"]=json.loads((here/"qwen_lora_holdout.json").read_text())["tuned"]["seconds_p50_p95"]
    output["full_CLI"]=json.loads((here/"cli_cross_pr_latency.json").read_text())["warm_seconds_min_median_p95_max"]
    a.out.write_text(json.dumps(output,indent=2))
    print({k:round(v["seconds"]["median"],3) for k,v in output.items() if isinstance(v,dict) and "seconds" in v},flush=True)
if __name__=="__main__":main()

"""Rank a real PostHog PR using the shipped CPU selector and print the tests to run."""
import argparse
import datetime as dt
import fcntl
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import zlib

import numpy as np
from dependency import ENV, git

HERE=Path(__file__).resolve().parent
QUERY_MODELS={"portfolio":"initialized","portfolio-replay":"replay-only","portfolio-focused":"failure-focused",
              "portfolio-graph":"graph-negative","portfolio-large":"large-warm","portfolio-trace":"failure-focused","portfolio-diff-edits":"diff-edits","portfolio-diff-sides":"diff-sides"}
SUITE=re.compile(r"\.(?:test|spec)\.[jt]sx?$")


def canonical_inventory(raw, repo):
    text=raw.strip()
    if text.startswith(("[","{")):
        data=json.loads(text)
        rows=data["paths"] if isinstance(data,dict) else data
    else:
        rows=text.splitlines()
    paths=set()
    for name in rows:
        path=Path(name)
        if path.is_absolute(): path=path.relative_to(repo)
        if ".." in path.parts: raise ValueError(f"Inventory path escapes repository: {name}")
        name=path.as_posix()
        if SUITE.search(name): paths.add(name)
    if not paths: raise ValueError("The Jest inventory contains no eligible test files")
    return sorted(paths)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo",type=Path,required=True,help="PostHog checkout with the historical Git objects")
    parser.add_argument("--base",required=True,help="Target branch, base tip or merge-base commit")
    parser.add_argument("--head",default="HEAD",help="PR revision")
    parser.add_argument("--inventory",type=Path,help="Pinned Jest file list in JSON or newline format")
    parser.add_argument("--percent",type=float,default=1.,help="Percentage of the entire eligible Jest inventory")
    parser.add_argument("--model",choices=("tree","cpu",*QUERY_MODELS),default="tree")
    parser.add_argument("--artifacts",type=Path,help="Extracted research artifact directory for the CPU ensemble")
    parser.add_argument("--encoder",type=Path,help="Local pinned CodeRankEmbed base snapshot")
    parser.add_argument("--cache",type=Path,help="Reusable Git-blob and document caches; required by the portfolio")
    parser.add_argument("--as-of",type=dt.date.fromisoformat,help="PR opening/CI day in UTC, defaults to the head commit date")
    parser.add_argument("--branch",help="PR branch identity for excluding matching historical changes")
    parser.add_argument("--paths-only",action="store_true",help="Emit one selected repository-relative path per line")
    parser.add_argument("--scores",action="store_true",help="Include every ranked file and score in the JSON output")
    args=parser.parse_args()
    if not 0<args.percent<=100: parser.error("--percent must be greater than zero and at most 100")
    if args.paths_only and args.scores: parser.error("--scores requires JSON output")
    uses_encoder=args.model.startswith("portfolio")
    if args.model!="tree" and not args.artifacts: parser.error("The selected model requires --artifacts")
    if uses_encoder and not (args.encoder and args.cache): parser.error("A portfolio requires --encoder and --cache")
    started=time.monotonic()
    repo=Path(git(args.repo,"rev-parse","--show-toplevel").decode().strip()).resolve()
    sha=git(repo,"rev-parse","--verify","--end-of-options",args.head+"^{commit}").decode().strip()
    target=git(repo,"rev-parse","--verify","--end-of-options",args.base+"^{commit}").decode().strip()
    base=git(repo,"merge-base",target,sha).decode().strip()
    if args.inventory:
        inventory=args.inventory.read_text()
    else:
        if sha!=git(repo,"rev-parse","HEAD").decode().strip():
            parser.error("Provide --inventory for a PR head other than the checked-out revision")
        inventory=subprocess.check_output(["pnpm","exec","jest","--listTests","--json","--maxWorkers=2"],
                                         cwd=repo/"frontend",env=ENV,timeout=600).decode()
    paths=canonical_inventory(inventory,repo)
    changed=git(repo,"diff","--name-only","--no-renames","--diff-filter=d","-z",base,sha)
    src=sorted(p.decode(errors="surrogateescape") for p in changed.split(b"\0") if p and not SUITE.search(p.decode(errors="surrogateescape")))
    c=dict(sha=sha,merge_base=base,src=src,n_universe_run=len(paths),gold=[])
    if args.model!="tree":
        day=args.as_of
        if day is None:
            # The commit header is available even in a clone with a shallow parent boundary.
            header=git(repo,"cat-file","commit",sha).split(b"\n\n",1)[0].splitlines()
            committer=next(line for line in header if line.startswith(b"committer "))
            day=dt.datetime.fromtimestamp(int(committer.rsplit(b" ",2)[1]),dt.timezone.utc).date()
        if args.branch: branch=args.branch
        elif sha==git(repo,"rev-parse","HEAD").decode().strip(): branch=git(repo,"rev-parse","--abbrev-ref","HEAD").decode().strip()
        else: branch=sha
        c.update(day=str(day),branch=branch if branch!="HEAD" else sha)
    with tempfile.TemporaryDirectory(prefix="posthog-selector-") as tmp:
        work=Path(tmp)
        (work/"cases.json").write_text(json.dumps([c]))
        (work/"inventory.jsonl").write_text(json.dumps(dict(sha=sha,paths=paths))+"\n")
        def run(script,*args):
            subprocess.run([sys.executable,str(HERE/script),*map(str,args)],stdout=sys.stderr,check=True,timeout=900)
        run("compact_inputs.py",repo,work/"cases.json",work/"inventory.jsonl",work/"inputs")
        prepared=work/"inputs"/(sha+".json.gz")
        if not prepared.is_file():
            raise ValueError(f"Unable to read the historical diff for {sha}. Fetch the missing Git objects for the head and merge base.")
        with gzip.open(prepared,"rt") as fp: item=json.load(fp)
        if item.get("missing"):
            raise ValueError("Missing historical test blobs for this inventory")
        if not src:
            # Git diff with an empty pathspec includes every changed test. Suppress that query.
            item["query"]="Changed files: "
            with gzip.open(prepared,"wt") as fp: json.dump(item,fp)
        ast_cache=work/"symbols.sqlite"
        if args.cache:
            shared=args.cache.resolve()
            shared.mkdir(exist_ok=True,parents=True)
            parser_key=hashlib.sha256((HERE/"dependency.py").read_bytes()).hexdigest()[:16]
            symbol_key=hashlib.sha256((HERE/"symbol_graph.py").read_bytes()).hexdigest()[:16]
            ast_cache=shared/("symbols-"+symbol_key+".sqlite")
            with (shared/"imports.lock").open("a") as lock:
                fcntl.flock(lock,fcntl.LOCK_EX)
                run("cached_dependency.py",repo,work,work/"dependencies",shared/("imports-"+parser_key+".sqlite"))
        else:
            run("dependency.py",repo,work,work/"dependencies")
        if args.model=="tree":
            run("score_tree.py",work/"inputs",work/"dependencies",HERE/"dependency_tree.txt",work/"scores")
        else:
            art=args.artifacts.resolve()
            run("score_graph_bag.py",work/"inputs",work/"dependencies",art/"graph-bag",work/"graph","--lexical-cache",work/"lexical")
            with ast_cache.with_suffix(".lock").open("a") as lock:
                fcntl.flock(lock,fcntl.LOCK_EX)
                run("symbol_graph.py",repo,work,work/"symbol-features",ast_cache)
            run("retrieve_history.py",work,work/"retrieved","--fresh",work/"cases.json","--references",art/"retrieval-references.json.gz")
            run("test_profile.py","features",repo,work,art/"profile-history.jsonl.gz",work/"profile-features","--coedit",work/"retrieved")
            run("coverage_features.py",repo,work,art/"coverage-final/coverage",work/"coverage-features","--snapshots",art/"coverage-final/snapshots.json")
            for family in ("symbol","profile","coverage"):
                run("score_graph_bag.py",work/"inputs",work/"dependencies",art/("bag-"+family),work/family,
                    "--lexical-cache",work/"lexical","--advanced",work/(family+"-features"))
            run("slate_features.py",work/"cases.json",work/"lexical",work/"dependencies",work/"symbol-features",work/"slate-features")
            run("score_slate.py",art/"slate-eval/decision.json",work/"slate-features",work/"graph",art/"slate-eval/budget-45.npz",work/"slate")
            channels=[name+"="+str(work/name) for name in ("graph","symbol","profile","coverage","slate")]
            run("score_mixture.py",work/"cases.json",work/"dependencies",art/"mix-coverage-cpu/decision.json",work/"scores",*channels)
        scored=json.loads((work/"scores"/(sha+".json")).read_text())
        if uses_encoder:
            from graph_heuristic import score
            from portfolio import nested, orders
            kind=QUERY_MODELS[args.model]
            decision=json.loads((art/("query-eval-"+kind)/"decision.json").read_text())
            epoch=decision["selected"][0]
            locked=json.loads((art/("portfolio-"+kind)/"decision.json").read_text())
            manifest=json.loads((art/"remote/dense/models/nomic/snapshot.json").read_text())
            for filename,checksum in manifest["weights"].items():
                with (args.encoder/filename).open("rb") as fp:
                    if hashlib.file_digest(fp,"sha256").hexdigest()!=checksum: raise ValueError("Encoder weights differ from pinned revision")
            cache=args.cache.resolve()/manifest["revision"]
            cache.mkdir(exist_ok=True,parents=True)
            record=cache/"fresh"/(sha+".json.gz")
            (work/"blind-cases.json").write_text(json.dumps([c]))
            with (cache/"index.lock").open("a") as lock:
                fcntl.flock(lock,fcntl.LOCK_EX)
                # Predictions also depend on the target branch. Rebuild the per-change query every time.
                record.unlink(missing_ok=True)
                (cache/"models").mkdir(exist_ok=True)
                link=cache/"models/nomic"
                if not link.exists(): link.symlink_to(args.encoder.resolve(),target_is_directory=True)
                run("dense_corpus.py",repo,work,cache,"--fresh",work)
                with gzip.open(record,"rt") as fp: needed=set(json.load(fp)["document_ids"])
                for shard in (cache/"encoded/nomic").glob("test-*.npz"):
                    with np.load(shard) as data: needed.difference_update(data["keys"].tolist())
                    if not needed: break
                if needed: run("dense_encode.py",cache,"nomic",0,"--parts",1,"--documents-only")
                predictions=work/"encoder"/"fold--1"/f"epoch-{epoch}"/"fresh"/(sha+".npz")
                diff_view = kind.removeprefix("diff-") if kind.startswith("diff-") else "unified"
                run("infer_code_query.py",cache,record,art/("remote/query-adapters/"+kind+"/fold--1")/f"adapter-{epoch}",predictions,
                    "--diff-view",diff_view)
                run("score_dense.py",cache,art/("query-eval-"+kind)/"decision.json",work/"encoder",work/"graph",work/"dense-scores")
            encoder=json.loads((work/"dense-scores"/(sha+".json")).read_text())
            assert encoder["paths"]==scored["paths"]==paths
            with np.load(work/"dependencies"/(sha+".npz")) as f: graph=score(f["x"])["symbol_diffusion"]
            joint=np.column_stack([scored["scores"],encoder["scores"],graph])
            prefix,tail=orders(joint,sha,[locked["prefix"],locked["continuation"]],full=True)
            arrangement=nested(prefix,tail,max(1,int(.01*len(paths))))
            if args.model=="portfolio-trace":
                from trace_exact import exact_order
                rule=json.loads((HERE/"challenger_lock.json").read_text())["decision"]["spec"]
                assert rule==dict(view="exact",weight=.5)
                with np.load(work/"coverage-features"/(sha+".npz")) as coverage:
                    assert coverage["paths"].tolist()==paths
                    arrangement=exact_order(sha,arrangement,graph,coverage["x"])
            ranks=np.empty(len(paths),dtype=int)
            ranks[arrangement]=np.arange(len(paths),0,-1)
            scored["scores"]=ranks.tolist()
    assert scored["paths"]==paths and np.isfinite(scored["scores"]).all()
    ties=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
    indices=np.lexsort((ties,-np.asarray(scored["scores"])))
    count=max(1,int(len(paths)*(args.percent/100.)))
    selected=[paths[i] for i in indices[:count]]
    if args.paths_only:
        print("\n".join(selected))
    else:
        out=dict(sha=sha,merge_base=base,model=(QUERY_MODELS[args.model].replace("-","_")+"_portfolio" if uses_encoder else {"tree":"dependency_tree","cpu":"coverage_cpu_mixture"}[args.model]),inventory_files=len(paths),percent=args.percent,
                 selected_count=count,files=selected,seconds=time.monotonic()-started)
        if args.model=="portfolio-trace": out["model"]="execution_profile_portfolio"
        if args.scores: out["ranking"]=[dict(path=paths[i],score=scored["scores"][i]) for i in indices]
        print(json.dumps(out,indent=2))


if __name__=="__main__":
    main()

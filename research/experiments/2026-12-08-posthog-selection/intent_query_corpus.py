"""Create matched semantic intent and path-only placebo query views using as-of Git subjects."""
import argparse
import gzip
import json
from pathlib import Path
import re
import subprocess

from dependency import ENV

TERM = re.compile(r"[A-Za-z][A-Za-z0-9_]{1,39}")
STRIP = re.compile(r"https?://\S+|\S+@\S+|\b[A-Fa-f0-9]{12,}\b|\b\S{40,}\b")


def normalized(text):
    return [s.lower() for s in TERM.findall(STRIP.sub(" ",text))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo",type=Path)
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    n = args.data / "night"
    roots = {"train":n/"mining","dev":args.data/"resume/qwen-ft/dev","retro":args.data/"resume/allfiles"}
    report = {}
    for phase,root in roots.items():
        covered=words=0
        cases=json.loads((root/"cases.json").read_text())
        for c in cases:
            sha=c["sha"]
            text=subprocess.check_output(["git","-C",str(args.repo),"log","--first-parent","--no-merges","--max-count=30",
                     "--format=%s",c["merge_base"]+".."+sha],env=ENV,timeout=60).decode(errors="replace")
            intent=normalized(text)[:128]
            covered+=bool(intent)
            words+=len(intent)
            terms=normalized(" ".join(c["src"])) or ["source"]
            placebo=[terms[i%len(terms)] for i in range(len(intent))]
            with gzip.open(n/"dense"/phase/(sha+".json.gz"),"rt") as fp: item=json.load(fp)
            assert item["sha"]==sha
            for tag,body in (("subject",intent),("path-placebo",placebo)):
                dest=args.out/tag/phase/(sha+".json.gz");dest.parent.mkdir(exist_ok=True,parents=True)
                compact=("Change description: "+" ".join(body)+"\n" if body else "")+item["compact"]
                with gzip.open(dest,"wt",compresslevel=2) as fp:json.dump(dict(item,compact=compact),fp)
        report[phase]=dict(changes=len(cases),with_subject=covered,words=words)
    (args.out/"coverage.json").write_text(json.dumps(report,indent=2))
    print(report,flush=True)


if __name__=="__main__":
    main()

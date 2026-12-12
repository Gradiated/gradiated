"""Choose a checkpoint on development cases only and log all candidates."""
import argparse
import json
from pathlib import Path
from compare import measure
p=argparse.ArgumentParser()
p.add_argument("cases",type=Path)
p.add_argument("out",type=Path)
p.add_argument("methods",nargs="+",help="checkpoint=score-directory")
a=p.parse_args()
folders={name:Path(root) for name,root in (item.split("=",1) for item in a.methods)}
result,_=measure(sorted(json.loads(a.cases.read_text()),key=lambda r:r["sha"]),folders)
def score(k):
    primary,*secondary=result["metrics"][k]["caught"]
    return primary,sum(secondary)
chosen=max(folders,key=score)
result["chosen"]=chosen
a.out.write_text(json.dumps(result,indent=2))
print(chosen)

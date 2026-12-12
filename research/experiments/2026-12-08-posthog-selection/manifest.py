"""Read the published path dictionary and losslessly expand ordered path index ranges."""
import json
from pathlib import Path

def read_manifest(path=None):
    if path is None:
        path=Path(__file__).with_name("replay_manifest.json")
    data=json.loads(Path(path).read_text())
    if data["format"]!=1: raise ValueError("unrecognized replay manifest format")
    names=data["path_dictionary"]
    def paths(ranges):
        result=[]
        for run in ranges.split(","):
            start,separator,end=run.partition("-")
            first=int(start)
            last=int(end) if separator else first
            if not 0<=first<=last<len(names): raise ValueError("invalid path dictionary range")
            result.extend(names[first:last+1])
        return result
    for row in data["cases"]:
        row["paths"]=paths(row["paths"])
        if "pointwise_sample" in row:
            row["pointwise_sample"]=paths(row["pointwise_sample"])
        yield row

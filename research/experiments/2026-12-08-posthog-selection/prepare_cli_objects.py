"""Populate a partial benchmark clone with the Git blobs the historical selector actually reads."""
import argparse
import gzip
import json
from pathlib import Path
import re
import subprocess
import tempfile


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("repo",type=Path);parser.add_argument("plan",type=Path)
    parser.add_argument("--provider",default="nebius");parser.add_argument("--name",default="tsel-exec-js6")
    a=parser.parse_args();rows=json.loads(gzip.decompress(a.plan.read_bytes()))
    git=["git","-C",str(a.repo)]
    remote=["tools/gradctl/gradctl","compute","ssh","--provider",a.provider,a.name,"--"]
    objects=set()
    for c in rows:
        s,base=c["sha"],c["merge_base"];assert all(re.fullmatch(r"[a-f0-9]{40}",v) for v in (s,base))
        changed=set(subprocess.check_output(git+["diff","--name-only","--no-renames","-z",base,s]).split(b"\0"))
        tests={p.encode() for p in c["paths"]}
        for rev in (base,s):
            for entry in subprocess.check_output(git+["ls-tree","-rz",rev]).split(b"\0"):
                if not entry:continue
                head,name=entry.split(b"\t",1);mode,kind,oid=head.split()
                if kind!=b"blob":continue
                if name in changed or name in tests or (rev==s and re.search(rb"\.(?:[cm]?[jt]sx?|json)$",name)):
                    objects.add(oid)
    listed=b"".join(oid+b"\n" for oid in sorted(objects))
    check=subprocess.run(remote+['cd ~/ph && GIT_NO_LAZY_FETCH=1 git cat-file --batch-check="%(objectname) %(objecttype)"'],
                         input=listed,capture_output=True,check=True,timeout=240)
    missing=[row.split()[0] for row in check.stdout.splitlines() if row.endswith(b" missing")]
    assert len(check.stdout.splitlines())==len(objects) and all(oid in objects for oid in missing)
    if missing:
        with tempfile.TemporaryFile() as pack:
            subprocess.run(git+["pack-objects","--stdout","--compression=2"],input=b"".join(k+b"\n" for k in missing),stdout=pack,check=True,timeout=600)
            size=pack.tell();pack.seek(0)
            subprocess.run(remote+['cd ~/ph && git index-pack --stdin >/dev/null'],stdin=pack,check=True,timeout=450)
    else:size=0
    print("prepared",len(rows),"heads;",len(missing),"new Git blobs;",size,"pack bytes",flush=True)


if __name__=="__main__":main()

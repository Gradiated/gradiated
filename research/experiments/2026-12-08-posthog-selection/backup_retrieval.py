"""Archive reproducible public research weights and measurements to a scoped private S3 prefix."""
import argparse
import base64
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile

from gradctl.compute.commands import bucket_credentials


def digest(path):
    with path.open("rb") as fp: return hashlib.file_digest(fp,"sha256").hexdigest()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("night",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--bucket",default="gradiated-dev-training-873716897517")
    parser.add_argument("--prefix",default="posthog-test-selection/2026-12-08-overnight/retrieval")
    parser.add_argument("--include",action="append",help="Archive only these explicit relative research artifact globs")
    args=parser.parse_args(); n=args.night
    args.out.mkdir(exist_ok=True,parents=True)
    files={}
    def add(pattern):
        found=sorted(p for p in n.glob(pattern) if p.is_file())
        if not found: raise ValueError(f"No artifact matches {pattern}")
        files.update({p.relative_to(n).as_posix():p for p in found})
    if args.include:
        for pattern in args.include:
            if Path(pattern).is_absolute() or ".." in Path(pattern).parts:parser.error("Use a relative artifact path inside the research runtime")
            add(pattern)
    else:
        for family in ("graph-bag","bag-symbol","bag-profile","bag-coverage"):
            for pat in ("*.txt","ensemble.json"): add(family+"/"+pat)
        for pat in ("retrieval-references.json.gz","profile-history.jsonl.gz","slate-eval/budget-45.npz","slate-eval/decision.json","mix-coverage-cpu/decision.json",
                    "mix-base-cpu/decision.json","portfolio-*/decision.json","query-eval-*/decision.json",
                    "remote/dense/models/*/snapshot.json","remote/query-adapters/*/fold--1/adapter-7/adapter_config.json",
                    "remote/query-adapters/*/fold--1/adapter-7/adapter_model.safetensors",
                    "coverage-final/snapshots.json","coverage-final/capture.json","coverage-final/coverage/*/inventory.json",
                    "coverage-final/coverage/*/suites/*.json.gz"):
            add(pat)
    checks={k:digest(v) for k,v in sorted(files.items())}
    manifest=json.dumps(checks,indent=2).encode()
    archive=args.out/"retrieval-and-coverage.tar.gz"
    with archive.open("wb") as stream,gzip.GzipFile(fileobj=stream,mode="wb",mtime=0,compresslevel=2) as compressed,tarfile.open(fileobj=compressed,mode="w|") as tf:
        for name,path in sorted(files.items()):
            info=tarfile.TarInfo(name);info.size=path.stat().st_size
            with path.open("rb") as fp: tf.addfile(info,fp)
        info=tarfile.TarInfo("SHA256.json");info.size=len(manifest);tf.addfile(info,io.BytesIO(manifest))
    checksum=digest(archive);tag=base64.b64encode(bytes.fromhex(checksum)).decode()
    key=args.prefix+"/"+checksum[:16]+".tar.gz"
    creds=bucket_credentials("tsel-retrieval-backup",args.bucket,[args.prefix],[],1)
    env=dict(os.environ,AWS_ACCESS_KEY_ID=creds["AccessKeyId"],AWS_SECRET_ACCESS_KEY=creds["SecretAccessKey"],
             AWS_SESSION_TOKEN=creds["SessionToken"],AWS_DEFAULT_REGION="us-east-1",AWS_PAGER="")
    env.pop("AWS_PROFILE",None)
    base=["aws","s3api"]
    obj=["--bucket",args.bucket,"--key",key]
    put=subprocess.run(base+["put-object",*obj,"--if-none-match","*","--body",str(archive),"--checksum-sha256",tag],
                       env=env,capture_output=True,timeout=600)
    if put.returncode and b"PreconditionFailed" not in put.stderr: raise RuntimeError("artifact upload failed")
    head=json.loads(subprocess.check_output(base+["head-object",*obj,"--checksum-mode","ENABLED","--output","json"],env=env,timeout=60))
    assert head["ContentLength"]==archive.stat().st_size and head["ChecksumSHA256"]==tag
    result=dict(storage="s3://"+args.bucket+"/"+key,sha256=checksum,verified_bytes=archive.stat().st_size,files=len(files))
    (args.out/"verified.json").write_text(json.dumps(result,indent=2))
    print(result,flush=True)


if __name__=="__main__":
    main()

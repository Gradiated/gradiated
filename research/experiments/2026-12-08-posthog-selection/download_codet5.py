"""Fetch the pinned public CodeT5+ embedding checkpoint and bind its serialization to a checksum."""
import argparse
import hashlib
import json
from pathlib import Path
from huggingface_hub import snapshot_download


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("out",type=Path);a=parser.parse_args()
    revision="d9f3a534af4252f04b10cd9f78e05037542d10f6";name="Salesforce/codet5p-110m-embedding"
    snapshot_download(name,revision=revision,local_dir=a.out,allow_patterns=["*.json","*.py","*.txt","pytorch_model.bin"])
    files={}
    for p in a.out.iterdir():
        if p.is_file() and p.name!="snapshot.json":
            with p.open("rb") as fp:files[p.name]=hashlib.file_digest(fp,"sha256").hexdigest()
    assert "pytorch_model.bin" in files
    (a.out/"snapshot.json").write_text(json.dumps(dict(repository=name,revision=revision,files=files),indent=2))


if __name__=="__main__":main()

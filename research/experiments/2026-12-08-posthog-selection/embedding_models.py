"""Resolve and checksum the public sub-1B embedding model snapshots used in this campaign."""
from pathlib import Path
import hashlib
import json
from huggingface_hub import model_info, snapshot_download

out=Path("dense/models")
out.mkdir(exist_ok=True,parents=True)
for name,source in (("qwen","Qwen/Qwen3-Embedding-0.6B"),("nomic","nomic-ai/CodeRankEmbed")):
    folder=out/name
    if (folder/"snapshot.json").exists():
        continue
    info=model_info(source)
    revision=info.sha
    patterns=["*.json","*.safetensors","*.txt","*.model","*.jinja","*.py"]
    snapshot_download(source,revision=revision,local_dir=folder,allow_patterns=patterns,
                      ignore_patterns=["onnx/*","openvino/*","**/.ipynb*"])
    hashes={}
    for file in sorted(folder.glob("*.safetensors")):
        with file.open("rb") as fp:
            hashes[file.name]=hashlib.file_digest(fp,"sha256").hexdigest()
    assert hashes
    manifest=dict(repository=source,revision=revision,weights=hashes)
    (folder/"snapshot.json").write_text(json.dumps(manifest,indent=2))
    print(name,revision,list(hashes),flush=True)

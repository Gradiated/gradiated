"""Cross an encoder checkpoint with both query views against an identical test vector bank."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
from peft import PeftModel
import torch
from transformers import AutoModel, AutoTokenizer

from dense_rank import compare_chunks, load_documents
from query_tune import Queries


@torch.inference_mode()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("phase", choices=("dev", "retro"))
    parser.add_argument("out", type=Path)
    parser.add_argument("--adapter", type=Path)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    root = args.data / "models/nomic"
    tokenizer = AutoTokenizer.from_pretrained(root, local_files_only=True)
    model = AutoModel.from_pretrained(root, local_files_only=True, trust_remote_code=True,
                                      torch_dtype=torch.bfloat16).cuda().eval()
    if args.adapter:
        model = PeftModel.from_pretrained(model, args.adapter, is_trainable=False).eval()
    documents = load_documents(args.data / "encoded/nomic")
    views = {name: Queries(tokenizer, diff_view=name) for name in ("unified", "edits")}
    for path in sorted((args.data / args.phase).glob("*.json.gz")):
        dest = args.out / (path.name.split(".")[0] + ".npz")
        if dest.exists():
            continue
        with gzip.open(path, "rt") as fp:
            record = json.load(fp)
        bank = [documents[k] for k in record["document_ids"]]
        values = {}
        for name, query in views.items():
            seqs = query.chunks(path)
            encoded = torch.cat([query.encode(model, seqs[j:j+32]) for j in range(0, len(seqs), 32)])
            values[name] = compare_chunks(encoded, bank)[:, 1].cpu().numpy()
            values[name + "_windows"] = len(seqs)
            assert len(values[name]) == len(record["paths"]) and np.isfinite(values[name]).all()
        temp = dest.with_suffix(".tmp.npz")
        np.savez_compressed(temp, **values)
        temp.replace(dest)


if __name__ == "__main__":
    main()

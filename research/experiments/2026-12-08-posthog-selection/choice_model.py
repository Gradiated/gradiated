"""Train and score a four-test contrastive slate with a single sub-1B causal language model."""
import argparse
import gzip
import json
from pathlib import Path
import random
import time

import torch
import torch.nn.functional as F
from peft import get_peft_model, LoraConfig, PeftModel, TaskType
from transformers import AutoModelForCausalLM, AutoTokenizer


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--base", required=True)
    parser.add_argument("--fold", type=int, default=-1)
    parser.add_argument("--folds", type=Path, required=True)
    parser.add_argument("--train", action="store_true")
    parser.add_argument("--separate-eval", type=Path)
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--batch", type=int, default=16)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    fold = json.loads(args.folds.read_text())
    torch.manual_seed(9870)
    torch.set_num_threads(2)
    tok = AutoTokenizer.from_pretrained(args.base)
    base = AutoModelForCausalLM.from_pretrained(args.base, dtype=torch.bfloat16, attn_implementation="sdpa").cuda()
    size = sum(p.numel() for p in base.parameters())
    assert size < 1_000_000_000
    print("base_parameters",size,flush=True)
    letters = "ABCD"
    targets = [tok.encode(c,add_special_tokens=False) for c in letters]
    assert all(len(t)==1 for t in targets)
    targets = torch.tensor([t[0] for t in targets],device="cuda")
    def encode(s):
        return tok.encode(s, add_special_tokens=False)
    before = encode("<|im_start|>system\nChoose the Jest test most likely to fail because of this change. Return one letter A, B, C or D.<|im_end|>\n<|im_start|>user\nChange:\n")
    after = encode("\nWhich test is most likely to fail?<|im_end|>\n<|im_start|>assistant\n" +
                   ("<think>\n\n</think>\n\n" if "Qwen3" in args.base else ""))
    options = [encode("\n"+letter+". ") for letter in letters]
    def read(file):
        with gzip.open(file,"rt") as fp:
            item = json.load(fp)
        head = before + encode(item["query"])[:500]
        docs = {int(i):encode(doc)[:160] for i,doc in item["docs"].items()}
        return item,head,docs
    def tokens(head,docs,group):
        return head + [t for label,idx in enumerate(group) for t in options[label]+docs[idx]] + after
    def margins(net,seqs):
        width = max(map(len,seqs))
        ids = torch.tensor([[tok.pad_token_id]*(width-len(v))+v for v in seqs], device="cuda")
        mask = torch.tensor([[0]*(width-len(v))+[1]*len(v) for v in seqs], device="cuda")
        # Absolute positions must be independent of other examples' left padding.
        positions = (mask.long().cumsum(-1)-1).clamp(min=0)
        logits = net(input_ids=ids, attention_mask=mask, position_ids=positions, use_cache=False, logits_to_keep=1).logits
        return logits[:, -1, targets].float()
    if args.train and not (args.out/"adapter"/"ready").exists():
        model = get_peft_model(base,LoraConfig(r=16,lora_alpha=32,lora_dropout=.05,target_modules=["q_proj","k_proj","v_proj","o_proj"],
                                               task_type=TaskType.CAUSAL_LM))
        optim = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),lr=7e-5)
        records = [read(f) for f in sorted(args.data.glob("*.json.gz"))
                   if args.fold == -1 or fold[f.name.split(".")[0]] != args.fold]
        rng = random.Random(91433)
        for epoch in range(args.epochs):
            rows = []
            for item, head, docs in records:
                negatives = item["negatives"]
                for pos in item["positive"]:
                    slots = list(range(4)) * 3
                    rng.shuffle(slots)
                    for step, slot in enumerate(slots):
                        # Alternate concentrated near-neighbors with broader contrasts.
                        other = (rng.sample(negatives[:48],3) if step%2==0 else
                                 [rng.choice(negatives[:48]),rng.choice(negatives[48:80]),rng.choice(negatives[80:])])
                        group = other.copy()
                        group.insert(slot,pos)
                        rows.append((tokens(head,docs,group),slot))
            rng.shuffle(rows)
            model.train()
            running = 0.
            for idx in range(0,len(rows),args.batch):
                batch = rows[idx:idx+args.batch]
                pred = margins(model,[v for v,_ in batch])
                loss = F.cross_entropy(pred,torch.tensor([slot for _,slot in batch],device="cuda"))
                optim.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
                optim.step()
                running += loss.detach().item()*len(batch)
            print("epoch",epoch+1,"groups",len(rows),"loss",running/len(rows),flush=True)
        model.save_pretrained(args.out/"adapter")
        (args.out/"adapter"/"ready").touch()
        model = model.merge_and_unload()
    else:
        model = PeftModel.from_pretrained(base,args.out/"adapter").merge_and_unload()
    model.eval()
    source = args.separate_eval or args.data
    output = args.out/("oof" if not args.separate_eval else source.name)
    output.mkdir(exist_ok=True)
    for file in sorted(source.glob("*.json.gz")):
        sha = file.name.split(".")[0]
        if not args.separate_eval and (args.fold == -1 or fold[sha] != args.fold):
            continue
        dest = output/(sha+".json")
        if dest.exists():
            continue
        start = time.monotonic()
        item,head,docs = read(file)
        ids = item["shortlist"]
        scores = {i:[] for i in ids}
        groups = []
        rng = random.Random("choice-eval:"+sha)
        for repeat in range(4):
            shuffle = ids.copy()
            rng.shuffle(shuffle)
            while len(shuffle)%4:
                shuffle.append(rng.choice([x for x in ids if x not in shuffle[-(len(shuffle)%4):]]))
            for idx in range(0,len(shuffle),4):
                group = shuffle[idx:idx+4]
                groups += [group, group[2:]+group[:2]]
        with torch.inference_mode():
            for idx in range(0,len(groups),args.batch):
                sub = groups[idx:idx+args.batch]
                val = margins(model,[tokens(head,docs,g) for g in sub])
                val = (val-val.mean(1,keepdim=True)).cpu().tolist()
                for group, values in zip(sub,val,strict=True):
                    for i,v in zip(group,values,strict=True):
                        scores[i].append(v)
        ranking = [sum(scores[i])/len(scores[i]) for i in ids]
        temp = dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=sha,paths=[item["paths"][str(i)] for i in ids],choice_scores=ranking,
                                        groups=len(groups),seconds=time.monotonic()-start)))
        temp.replace(dest)


if __name__ == "__main__":
    main()

"""Merge an adapter into its exact parent for inference."""
import sys
import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM,AutoTokenizer
base,adapter,out=sys.argv[1:]
model=AutoModelForCausalLM.from_pretrained(base,dtype=torch.bfloat16)
PeftModel.from_pretrained(model,adapter).merge_and_unload(safe_merge=True).save_pretrained(out)
AutoTokenizer.from_pretrained(base).save_pretrained(out)

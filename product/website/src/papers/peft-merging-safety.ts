import type { PaperGuide } from "./types";

export const peftMergingSafetyPapers: PaperGuide[] = [
  {
    slug: "dora",
    shortTitle: "DoRA",
    title: "DoRA: Weight-Decomposed Low-Rank Adaptation",
    authors: "Liu et al. (NVIDIA)",
    year: 2024,
    arxivId: "2402.09353",
    arxivUrl: "https://arxiv.org/abs/2402.09353",
    category: "PEFT, Merging & Safety",
    oneLiner:
      "Decouple weight magnitude from low-rank directional updates to close the accuracy gap between LoRA and full fine-tuning with zero inference overhead.",
    story:
      "Standard LoRA forces weight magnitude and direction to move together inside one low-rank subspace — whereas full fine-tuning freely rotates direction while barely changing magnitude. DoRA decomposes weights into a learned column-magnitude vector $m$ and a unit-normalized directional matrix $(W_0 + BA)$, routinely beating LoRA at lower ranks.",
    insight:
      "Parameterize the adapted weight matrix as $$W' = m \\odot \\frac{W_0 + BA}{\\|W_0 + BA\\|_c}$$ with the column norm $\\|\\cdot\\|_c$ detached during backprop, then fold $W'$ back into standalone linear layers at export for zero serving overhead. While `grad` v0 trains standard LoRA rather than DoRA natively, it mirrors the same zero-overhead merged-export workflow with `adapters.LoRA(rank=32, merge_on_export=True)` — and lets you upload externally trained DoRA-merged weights via `client.artifacts.upload(..., format='merged_safetensors')` for unified evaluation.",
    whyGrad:
      "Use `SFTRecipe` with `adapters.LoRA(rank=32, alpha=32, merge_on_export=True)` for calibrated single-GPU PEFT baselines on `grad`, and import any standalone DoRA-merged checkpoint via `client.artifacts.upload()` to benchmark head-to-head on pinned commonsense evals.",
    whenToUse:
      "Use DoRA when standard LoRA underperforms full fine-tuning on reasoning or instruction tasks at low rank ($r \\le 16$) and you still want zero extra inference latency after merging weights. When rank 32 LoRA already matches your eval ceiling, standard LoRA trains faster with simpler checkpoints.",
    relatedPapers: [
      {
        slug: "lora-plus",
        note: "Keeps standard LoRA parameterization but accelerates convergence by setting a higher learning rate on matrix $B$ than $A$.",
      },
      {
        slug: "loreft",
        note: "Adapts frozen representations via tiny linear interventions rather than low-rank weight deltas.",
      },
      {
        slug: "ties-merging",
        note: "Combines multiple already-trained LoRA or full-weight specialists without joint retraining.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference: native DoRA magnitude decomposition runs in PEFT/PyTorch outside `grad` v0; `grad` runs the matched merged-LoRA baseline and evaluates imported DoRA checkpoints head-to-head.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Import Commonsense170K into a versioned grad dataset",
        explanation:
          "Pull the public reasoning benchmark server-side so both LoRA baselines and external DoRA runs share the exact same split. Pulling Commonsense170K into a versioned dataset guarantees identical train/eval splits across LoRA and DoRA runs.",
        gradCall:
          'client.datasets.from_hf("zwhe99/commonsense_170k", split="train", limit=20000, name="commonsense-170k")',
      },
      {
        title: "Train the matched merged-LoRA baseline on 1× GPU",
        explanation:
          "Keep alpha=32 fixed so lr='auto' stays calibrated across ranks, and set merge_on_export=True to produce standalone merged_safetensors with zero inference overhead. Exporting merged safetensors produces a zero-overhead baseline checkpoint for head-to-head latency and accuracy checks.",
        gradCall:
          'SFTRecipe(model="qwen/qwen3-8b", adapter=adapters.LoRA(rank=32, alpha=32, merge_on_export=True))',
      },
      {
        title: "Upload an external DoRA checkpoint and compare on benchmarks",
        explanation:
          "Register a merged DoRA checkpoint from PEFT via client.artifacts.upload() and benchmark it next to your grad LoRA baseline on arc_challenge or hellaswag. Uploading an external PEFT DoRA artifact into `grad` lets you score both checkpoints on the exact same pinned eval suite.",
        gradCall:
          'client.artifacts.upload("./dora-merged", base="qwen/qwen3-8b", format="merged_safetensors", name="dora-commonsense-8b").wait()',
      },
    ],
    gotchas: [
      "In DoRA itself (PEFT use_dora=True), keep weight_decay low (0.0–0.01) so AdamW does not shrink the learned magnitude vector m toward zero.",
      "On grad LoRA runs, keep alpha=32 when changing rank so calibrated lr='auto' remains properly scaled.",
      "Always benchmark DoRA against a properly tuned LoRA run at the same `alpha` and merged export (`merge_on_export=True`); many reported DoRA wins shrink once LoRA targets all linear projections (attention + MLP) rather than `q_proj`/`v_proj` alone.",
    ],
    linesOfCode: 24,
    typicalBaselineLoc: "~850 LOC PEFT + custom Linear wrapper",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~22 min",
        estCost: "~$1.85",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~11 min",
        estCost: "~$0.90",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://zwhe99/commonsense_170k",
        label: "Commonsense170K",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/zwhe99/commonsense_170k",
        sourceLabel: "Hugging Face",
        examples: "170,420 reasoning pairs",
      },
      {
        id: "benchmark://arc_challenge",
        label: "ARC-Challenge (built-in eval)",
        source: "grad built-in benchmark (pinned)",
        sourceUrl: "https://huggingface.co/datasets/allenai/ai2_arc",
        sourceLabel: "Hugging Face",
        examples: "1,172 science reasoning questions",
      },
    ],
    primitives: [
      { label: "SFT recipe", href: "/docs/training/recipes/sft/" },
      { label: "Artifacts & uploads", href: "/docs/training/artifacts/" },
      {
        label: "Training parameters",
        href: "/docs/reference/training-parameters/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, adapters, optim, splits
from grad.recipes import SFTRecipe

client = Grad()
dataset = client.datasets.from_hf(
    "zwhe99/commonsense_170k", split="train", limit=20000, name="commonsense-170k"
)

# 1. Train the matched zero-overhead merged LoRA baseline on grad
lora_run = client.runs.create(
    dataset=dataset,
    name="lora-commonsense-8b",
    recipe=SFTRecipe(
        model="qwen/qwen3-8b",
        adapter=adapters.LoRA(rank=32, alpha=32, merge_on_export=True),
        optimizer=optim.AdamW(lr="auto", weight_decay=0.01, grad_clip=1.0),
        split=splits.Random(0.05),
    ),
    max_cost_usd=5.0,
).wait()

# 2. Import an externally merged DoRA checkpoint (PEFT use_dora=True) and benchmark both
dora_art = client.artifacts.upload(
    "./dora-merged", base="qwen/qwen3-8b", format="merged_safetensors", name="dora-commonsense-8b"
).wait()
eval_ds = client.datasets.from_benchmark("arc_challenge", limit=250)
ev = client.evals.create(
    name="dora-vs-lora-arc",
    models=["qwen/qwen3-8b", lora_run.artifact.ref, dora_art.ref],
    dataset=eval_ds,
    baseline="qwen/qwen3-8b",
).wait()
print(ev.summary)`,
    tsCode: `import { Grad, recipes } from "@gradiated/grad";

const grad = new Grad();
const dataset = await grad.datasets.fromHf("zwhe99/commonsense_170k", {
  split: "train",
  limit: 8000,
  name: "commonsense-170k",
});

const run = await grad.runs
  .create({
    dataset,
    name: "dora-baseline-qwen3-8b",
    recipe: recipes.sft({
      model: "qwen/qwen3-8b",
      epochs: 2,
    }),
    maxCostUsd: 10,
  })
  .wait();

console.log(run.artifact.id, run.evalReport);`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Train the merged LoRA baseline and benchmark against an uploaded DoRA checkpoint
grad datasets import hf zwhe99/commonsense_170k --split train --limit 20000 --name commonsense-170k
grad train --dataset commonsense-170k --name lora-commonsense-8b --recipe sft \\
  --model qwen/qwen3-8b --adapter-rank 32 --set adapter.merge_on_export=true --max-cost-usd 5 --wait

# 3. Upload a locally trained DoRA-merged folder and evaluate both on ARC-Challenge
grad artifacts upload ./dora-merged --base qwen/qwen3-8b --format merged_safetensors --name dora-commonsense-8b
grad datasets import benchmark arc_challenge --limit 250
grad eval --name dora-vs-lora --models qwen/qwen3-8b,lora-commonsense-8b@latest,dora-commonsense-8b@latest \\
  --dataset arc_challenge-250 --baseline qwen/qwen3-8b --wait`,
    dryRunOutput: `Plan      lora-commonsense-8b · recipe=sft · model=qwen/qwen3-8b
Dataset   commonsense-170k v1 (20,000 records · random 5% eval)
Params    adapter=lora(r=32, alpha=32, merge_on_export=true), lr=5.0e-4 (auto)
Memory    min_gpu_memory_gb=36 (1× H100 80 GB)
Estimate  ~22 min · ~$1.85 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "Commonsense Reasoning (8 tasks)",
        paperReported:
          "+1.0% to +3.7% over LoRA across LLaMA-7B/8B with zero inference overhead",
        templateSetup:
          "Research reference · grad merged-LoRA baseline + uploaded DoRA artifact head-to-head eval",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Commonsense Reasoning (8-Task Avg)",
        context: "LLaMA-3-8B (DoRA r=32 vs. LoRA r=32)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "LoRA (r=32)",
        baselineValue: 80.8,
        methodLabel: "DoRA (r=32)",
        methodValue: 85.2,
        deltaLabel: "+4.4 pts",
      },
      {
        metric: "Commonsense Reasoning (Half-Rank)",
        context: "LLaMA-7B (DoRA r=16 vs. LoRA r=32)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "LoRA (r=32)",
        baselineValue: 74.7,
        methodLabel: "DoRA (r=16)",
        methodValue: 77.5,
        deltaLabel: "+2.8 pts",
      },
    ],
    bibtex: `@inproceedings{liu2024dora,
  title={DoRA: Weight-Decomposed Low-Rank Adaptation},
  author={Liu, Shih-Yang and others},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "lora-plus",
    shortTitle: "LoRA+",
    title: "LoRA+: Differential Learning Rates for Low-Rank Adaptation",
    authors: "Hayou et al.",
    year: 2024,
    arxivId: "2402.12354",
    arxivUrl: "https://arxiv.org/abs/2402.12354",
    category: "PEFT, Merging & Safety",
    oneLiner:
      "Analyze muP width-scaling of LoRA learning rates — using lr_B = 16× lr_A in custom PyTorch optimizers or calibrated per-width auto LRs on grad.",
    story:
      "Nearly every LoRA script hands one unscaled learning rate to both $A$ and $B$ regardless of model width. Using maximal-update parameterization ($\\mu\\text{P}$), Hayou et al. proved that sharing a naive LR makes LoRA feature learning asymptotically inefficient as width grows — and setting $\\eta_B = 16\\,\\eta_A$ accelerates convergence at zero extra FLOPs.",
    insight:
      "Per-parameter optimizer groups (`optim.ParamGroup`) are deferred past `grad` v0, so exact asymmetric `lora_A` vs. `lora_B` learning rates ($\\eta_B = \\lambda\\,\\eta_A$) require a local PyTorch optimizer. In `grad` today, the catalog applies width-calibrated learning rates per model (`optim.AdamW(lr='auto', objective='sft')`) and lets you schedule exact per-step cosine decay and log convergence curves via `trainer.log_metrics()`.",
    whyGrad:
      "Interactive `Trainer` lets you run custom per-step cosine schedules over calibrated LoRA learning rates, checkpoint intermediate states with `trainer.save_state()`, and compare convergence speed directly in `grad trainers watch`.",
    whenToUse:
      "Use LoRA+ asymmetric learning rates ($\\eta_B = \\lambda \\eta_A$, $\\lambda \\approx 16$) when training wide models with standard LoRA and loss plateaus slowly in early epochs. Because it costs zero extra FLOPs or memory, it is a drop-in optimizer upgrade whenever your trainer exposes separate `A`/`B` parameter groups.",
    relatedPapers: [
      {
        slug: "dora",
        note: "Changes the LoRA weight parameterization into magnitude and direction instead of changing optimizer learning-rate ratios.",
      },
      {
        slug: "loreft",
        note: "Replaces weight-space LoRA updates with much smaller representation-space interventions.",
      },
      {
        slug: "ties-merging",
        note: "Operates post-training to merge multiple LoRA adapters cleanly without sign interference.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference: per-matrix `param_groups` (`lora_A` vs. `lora_B`) are deferred past `grad` v0; `grad` exposes calibrated per-width LRs and custom step-level cosine scheduling on `Trainer`.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Open a single-GPU LoRA trainer on qwen/qwen3-8b",
        explanation:
          "Start with adapters.LoRA(rank=16, alpha=32) — keeping alpha=32 aligns with grad's per-model LR calibration curve. Fixing `alpha=32` keeps effective update scaling consistent with `grad`'s model calibration curves.",
        gradCall:
          'client.trainers.create("qwen/qwen3-8b", name="lora-cosine-sweep", max_cost_usd=4.0, adapter=adapters.LoRA(rank=16, alpha=32))',
      },
      {
        title: "Drive a custom per-step cosine LR schedule",
        explanation:
          "Pass an explicit cosine-decayed float lr to optim.AdamW(lr=lr_t, grad_clip=1.0) on each optimizer step. Explicit per-step cosine decay gives full control over warmup and tail annealing inside a custom loop.",
        gradCall: "trainer.optim_step(optim.AdamW(lr=lr_t, grad_clip=1.0))",
      },
      {
        title: "Log step-level loss and LR curves to grad trainers watch",
        explanation:
          "Record per-step loss, grad_norm, and lr via trainer.log_metrics() and promote the best checkpoint via ckpt.promote(). Logging `grad_norm` next to `lr` in `grad trainers watch` makes unstable learning-rate ratios visible within the first 20 steps.",
        gradCall:
          'trainer.log_metrics(opt_res.step, {"loss": fb_res.loss, "lr": lr_t})',
      },
    ],
    gotchas: [
      "If implementing exact LoRA+ locally in PyTorch/PEFT, lower $\\eta_A$ by $2\\times\\text{–}4\\times$ compared to vanilla LoRA before multiplying $\\eta_B$ by $16\\times$, and keep `grad_clip=1.0` during warmup.",
      "In grad, optim.ParamGroup raises NotAvailableInV0Error — use lr_scale on SFTRecipe or step-level lr floats on Trainer to sweep learning-rate scaling cleanly.",
      "Never crank $\\eta_B$ up without first cutting $\\eta_A$ below your vanilla LoRA learning rate: keeping $\\eta_A$ high while multiplying $\\eta_B$ by $16\\times$ causes immediate gradient spikes during warmup.",
    ],
    linesOfCode: 27,
    typicalBaselineLoc: "~650 LOC HF Trainer + custom create_optimizer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~14 min",
        estCost: "~$1.15",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast width comparison · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~8 min",
        estCost: "~$0.65",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://tatsu-lab/alpaca",
        label: "Alpaca Instruction Tuning",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/tatsu-lab/alpaca",
        sourceLabel: "Hugging Face",
        examples: "52,002 instruction pairs",
      },
    ],
    primitives: [
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      {
        label: "Tuning & troubleshooting",
        href: "/docs/training/tuning-troubleshooting/",
      },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import math
from datasets import load_dataset
from grad import Grad, Record, adapters, losses, optim

client = Grad()
rows = list(load_dataset("tatsu-lab/alpaca", split="train[:3200]"))
records = [
    Record(messages=[
        {"role": "user", "content": f"{r['instruction']}\\n{r['input']}".strip()},
        {"role": "assistant", "content": r["output"]},
    ])
    for r in rows
]
PEAK_LR, TOTAL_STEPS = 5e-4, 100  # calibrated Qwen3-8B LoRA peak LR

with client.trainers.create(
    "qwen/qwen3-8b",
    name="lora-cosine-sweep",
    max_cost_usd=4.0,
    total_steps=TOTAL_STEPS,
    adapter=adapters.LoRA(rank=16, alpha=32, merge_on_export=True),
) as trainer:
    for step in range(TOTAL_STEPS):
        batch = records[step * 32 : (step + 1) * 32]
        lr_t = PEAK_LR * (0.1 + 0.9 * 0.5 * (1.0 + math.cos(math.pi * step / TOTAL_STEPS)))
        fb = trainer.forward_backward(batch, loss=losses.CrossEntropy())
        opt = trainer.optim_step(optim.AdamW(lr=lr_t, grad_clip=1.0))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"loss": fb_res.loss, "lr": lr_t})

    ckpt = trainer.save_state("final").result().checkpoint
    artifact = ckpt.promote(name="lora-cosine-8b")
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Run the calibrated cosine-LR LoRA training loop
python train.py

# 3. Watch live loss, LR, and grad_norm curves
grad trainers watch lora-cosine-sweep`,
    dryRunOutput: `Trainer   trn_6a2c9e1f4d8b3075a2e1f948 · lora-cosine-sweep (running)
Model     qwen/qwen3-8b · LoRA(rank=16, alpha=32) · cosine LR 5.0e-4 → 5.0e-5
Step 001  loss=1.8420  lr=5.00e-04  grad_norm=0.71
Step 050  loss=1.1245  lr=2.75e-04  grad_norm=0.42
Step 100  loss=0.9812  lr=5.00e-05  grad_norm=0.31
Promoted  lora-cosine-8b@2026-12-01-1 (merged_safetensors · 1× H100 · ~$1.15)`,
    benchmarks: [
      {
        benchmark: "Convergence speed & accuracy",
        paperReported:
          "Up to 2× faster convergence & +1–2% accuracy on MNLI/FLAN-v2 at identical FLOPs",
        templateSetup:
          "Research reference for asymmetric param_groups · grad calibrated cosine-LR Trainer loop",
      },
    ],
    benchmarkCharts: [
      {
        metric: "MNLI Validation Accuracy",
        context: "RoBERTa-base / Llama-7B (LoRA+ vs. standard LoRA)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Standard LoRA (λ=1)",
        baselineValue: 86.2,
        methodLabel: "LoRA+ (λ=16)",
        methodValue: 87.8,
        deltaLabel: "+1.6 pts",
      },
      {
        metric: "Convergence Speed at Identical FLOPs",
        context: "Steps to reach target validation loss (LoRA+ vs. LoRA)",
        unit: "×",
        baselineLabel: "Standard LoRA",
        baselineValue: 1,
        methodLabel: "LoRA+",
        methodValue: 2,
        deltaLabel: "2.0× faster",
      },
    ],
    bibtex: `@inproceedings{hayou2024loraplus,
  title={LoRA+: Efficient Low Rank Adaptation of Large Models},
  author={Hayou, Soufiane and Ghosh, Nikhil and Yu, Bin},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "loreft",
    shortTitle: "LoReFT",
    title: "ReFT / LoReFT: Representation Finetuning for Language Models",
    authors: "Wu et al. (Stanford)",
    year: 2024,
    arxivId: "2404.03592",
    arxivUrl: "https://arxiv.org/abs/2404.03592",
    category: "PEFT, Merging & Safety",
    oneLiner:
      "Freeze 100% of model weights and learn tiny low-rank orthogonal interventions directly on residual-stream activations — matching LoRA with 15×–65× fewer parameters.",
    story:
      "Even LoRA modifies millions of parameters across dozens of projection matrices. Drawing on mechanistic interpretability, LoReFT freezes every single weight and intervenes directly on tiny rank-4 subspaces of intermediate hidden states — producing sub-2 MB adapters that rival or beat LoRA.",
    insight:
      "LoReFT applies a low-rank subspace intervention $$\\Phi(h) = h + R^\\top (Wh + b - Rh)$$ with orthonormal $R$ across middle layers at prefix/suffix token positions. Residual-stream activation hooks are not a built-in `grad` v0 adapter (`grad` LLMs train `adapters.LoRA` or `adapters.PrefixKV`), so in `grad` today you can compare ultra-compact rank-4 LoRA (`adapters.LoRA(rank=4, alpha=32)`) or zero-weight-change `CartridgeRecipe` (`adapters.PrefixKV`) for tiny hot-swappable adapters.",
    whyGrad:
      "`grad`'s `adapters.LoRA(rank=4, alpha=32)` exports a tiny ~10 MB PEFT adapter that hot-swaps cleanly on shared vLLM/SGLang base weights, while `CartridgeRecipe` freezes 100% of weights for prefix-only adaptation.",
    whenToUse:
      "Use representation-level interventions (or ultra-low-rank adapters) when you need hundreds of tiny, tenant-specific adapters with minimal storage per adapter and a strictly frozen base model. When you need heavy new domain knowledge or format overhaul, rank-16/32 LoRA or full SFT has much higher capacity.",
    relatedPapers: [
      {
        slug: "repe",
        note: "Uses training-free steering vectors extracted from contrastive pairs rather than gradient-trained low-rank projections.",
      },
      {
        slug: "dora",
        note: "Modifies weight matrices directly with magnitude-direction decomposition for higher capacity and zero-overhead merging.",
      },
      {
        slug: "cartridges",
        note: "Also keeps base weights 100% frozen, optimizing compact prefix KV caches instead of intermediate hidden-state hooks.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference: `pyvene` residual-stream interventions run outside `grad` v0; `adapters.LoRA(rank=4)` and `CartridgeRecipe(PrefixKV)` provide `grad`'s ultra-compact adapters.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Configure an ultra-compact rank-4 LoRA adapter",
        explanation:
          "Drop rank to 4 while keeping alpha=32 so grad's calibrated learning rate stays valid while cutting adapter size 8× vs. rank-32. Dropping LoRA rank to 4 while holding `alpha=32` cuts adapter footprint 8× while preserving calibrated step sizes.",
        gradCall:
          'client.trainers.create("qwen/qwen3-8b", name="compact-r4-commonsense", max_cost_usd=4.0, adapter=adapters.LoRA(rank=4, alpha=32))',
      },
      {
        title: "Train with standard cross-entropy and calibrated LR",
        explanation:
          "Pipeline forward_backward(losses.CrossEntropy()) and optim_step(optim.AdamW(lr='auto', objective='sft')) over Commonsense170K. Standard cross-entropy with calibrated `lr='auto'` provides a fast baseline on Commonsense170K.",
        gradCall: 'trainer.optim_step(optim.AdamW(lr="auto", objective="sft"))',
      },
      {
        title: "Export a tiny hot-swappable peft_lora bundle",
        explanation:
          "Keep merge_on_export=False so multiple compact adapters hot-swap on one shared Qwen3-8B deployment. Keeping `merge_on_export=False` produces lightweight adapters that hot-swap onto one shared serving pool.",
        gradCall:
          'trainer.export(name="compact-r4-commonsense-8b").result().artifact',
      },
    ],
    gotchas: [
      "If implementing exact LoReFT locally with pyvene, use a 10×–20× higher learning rate (1e-3 to 4e-3) than LoRA and never merge into static linear weights because interventions are position-specific.",
      "On grad, use CartridgeRecipe when you specifically want 100% frozen base weights with prefix-only learned representations.",
      "Verify adapter capacity on multi-step or long-output tasks before shrinking rank too aggressively: tiny interventions excel on structured classification and short reasoning but underfit long-form code generation.",
    ],
    linesOfCode: 22,
    typicalBaselineLoc: "~900 LOC pyvene + HF Trainer intervention loop",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~14 min",
        estCost: "~$1.10",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~8 min",
        estCost: "~$0.60",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://zwhe99/commonsense_170k",
        label: "Commonsense170K",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/zwhe99/commonsense_170k",
        sourceLabel: "Hugging Face",
        examples: "170,420 reasoning pairs",
      },
    ],
    primitives: [
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      {
        label: "Context Cartridges (PrefixKV)",
        href: "/docs/training/recipes/cartridges/",
      },
      { label: "Primitives reference", href: "/docs/reference/primitives/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from datasets import load_dataset
from grad import Grad, Record, adapters, losses, optim

client = Grad()
rows = list(load_dataset("zwhe99/commonsense_170k", split="train[:3200]"))
records = [
    Record(messages=[
        {"role": "user", "content": r["instruction"]},
        {"role": "assistant", "content": r["output"]},
    ])
    for r in rows
]

with client.trainers.create(
    "qwen/qwen3-8b",
    name="compact-r4-commonsense",
    max_cost_usd=4.0,
    adapter=adapters.LoRA(rank=4, alpha=32),
) as trainer:
    for step in range(0, len(records), 32):
        fb = trainer.forward_backward(records[step : step + 32], loss=losses.CrossEntropy())
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="sft"))
        trainer.log_metrics(opt.result().step, {"loss": fb.result().loss})
    artifact = trainer.export(name="compact-r4-commonsense-8b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Train the ultra-compact rank-4 adapter baseline
python train.py

# 3. Monitor live loss and export size
grad trainers watch compact-r4-commonsense
grad artifacts download compact-r4-commonsense-8b@latest --output ./compact-r4`,
    dryRunOutput: `Trainer   trn_4e1b7a9c2d5f8036e9a4b120 · compact-r4-commonsense (running)
Model     qwen/qwen3-8b · LoRA(rank=4, alpha=32) · lr=5.0e-4 (auto)
Step 001  loss=1.6210  grad_norm=0.64
Step 100  loss=0.7145  grad_norm=0.28
Exported  compact-r4-commonsense-8b@2026-12-01-1 (peft_lora · ~11 MB · ~$1.10)`,
    benchmarks: [
      {
        benchmark: "Commonsense Reasoning",
        paperReported:
          "Beats LoRA and DoRA with 15×–65× fewer trainable parameters",
        templateSetup:
          "Research reference for pyvene LoReFT · ultra-compact rank-4 LoRA comparison on qwen/qwen3-8b",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Commonsense Reasoning (8-Task Avg)",
        context: "LLaMA-7B (LoReFT 0.03% params vs. LoRA 0.83% params)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "LoRA (0.83% params)",
        baselineValue: 74.7,
        methodLabel: "LoReFT (0.03% params)",
        methodValue: 80.2,
        deltaLabel: "+5.5 pts · 27× smaller",
      },
    ],
    bibtex: `@inproceedings{wu2024reft,
  title={ReFT: Representation Finetuning for Language Models},
  author={Wu, Zhengxuan and others},
  booktitle={NeurIPS},
  year={2024}
}`,
  },
  {
    slug: "ties-merging",
    shortTitle: "TIES-Merging",
    title: "TIES-Merging: Resolving Interference When Merging Models",
    authors: "Yadav et al. (UNC Chapel Hill)",
    year: 2023,
    arxivId: "2306.01708",
    arxivUrl: "https://arxiv.org/abs/2306.01708",
    category: "PEFT, Merging & Safety",
    oneLiner:
      "Merge multiple fine-tuned specialist LoRA artifacts into one multi-skill adapter with zero training GPUs by trimming noisy deltas and electing consensus signs.",
    story:
      "Naive parameter averaging across specialist checkpoints routinely drops 10–30 points because 80%+ of fine-tuning deltas are tiny noise and opposing signs cancel each other out. TIES-Merging trims small deltas, elects a consensus sign per parameter, and averages only agreeing values.",
    insight:
      "Take specialist LoRA `safetensors` sharing one base model, Trim each task vector $\\tau_t$ to its top $k\\%$ entries by magnitude, Elect the consensus sign $\\gamma_m = \\operatorname{sgn}\\!\\left(\\sum_t \\hat{\\tau}_t\\right)$ by total magnitude across specialists, and Disjoint-Merge only matching-sign entries.",
    whyGrad:
      "Server-side `grad.mergers` is deferred past v0, so this script runs exact TIES-Merging locally in 15 lines of PyTorch over standard `peft_lora` artifacts downloaded via `client.artifacts.download()`, uploads the merged adapter back via `client.artifacts.upload()`, and benchmarks it with `client.evals.create()` — zero training GPUs.",
    whenToUse:
      "Use TIES-Merging when you already have 2 to 6 specialist LoRA adapters trained on the exact same base model (e.g. math + SQL + instruction following) and want one multi-task adapter in seconds on CPU with zero GPU retraining. If tasks conflict heavily after merging, run a short multi-task SFT or distillation pass on top.",
    relatedPapers: [
      {
        slug: "dora",
        note: "Improves individual adapter training quality rather than combining multiple separately trained adapters.",
      },
      {
        slug: "sdft",
        note: "Prevents forgetting across sequential skills during training instead of merging independent specialists afterward.",
      },
      {
        slug: "lora-plus",
        note: "Speeds up single-task LoRA optimization without addressing cross-adapter sign interference.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Exact TIES-Merging runs locally on CPU over downloaded `grad` `peft_lora` safetensors, then uploads right back into `grad` for pinned benchmark evaluation.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Download two specialist peft_lora artifacts sharing one base",
        explanation:
          "Verify both specialists were trained on the exact same base model (e.g. qwen/qwen3-8b) and download their verified PEFT directories. Checking identical base model, rank, and target modules up front avoids silent shape mismatches during tensor merging.",
        gradCall:
          'client.artifacts.download("specialist-math@latest", "./math-lora")',
      },
      {
        title: "Run exact Trim → Elect Sign → Disjoint Merge on CPU",
        explanation:
          "Load both adapter_model.safetensors with safetensors.torch, trim to top density=0.4 by magnitude, elect the dominant sign, and average agreeing entries. Trimming low-magnitude deltas and electing a dominant sign eliminates destructive cancellation between specialists.",
        gradCall: "ties_merge_tensors([math_sd, code_sd], density=0.4)",
      },
      {
        title: "Upload the merged LoRA back to grad and evaluate",
        explanation:
          "Register the merged PEFT directory via client.artifacts.upload(..., base='qwen/qwen3-8b', format='peft_lora') and score it on pinned gsm8k and ifeval. Uploading the merged safetensors back to `grad` lets you benchmark both original skills on pinned evals immediately.",
        gradCall:
          'client.artifacts.upload("./merged-lora", base="qwen/qwen3-8b", format="peft_lora", name="ties-math-code").wait()',
      },
    ],
    gotchas: [
      "All merged artifacts MUST share the exact same base model, LoRA rank, and target_modules in adapter_config.json.",
      "Density 0.2–0.5 is the sweet spot; above 0.7 sign-cancellation noise leaks back in.",
      "Sweep `density` across `[0.2, 0.4, 0.6]` on CPU (each merge takes under 2 seconds) and score every candidate with `grad evals create` on all constituent tasks before picking the production merge.",
    ],
    linesOfCode: 34,
    typicalBaselineLoc: "~700 LOC mergekit config + manual sharding",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (2 specialist LoRAs · CPU merge)",
        compute: "CPU merge + eval",
        duration: "~4 min",
        estCost: "$0.00 train GPU",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (2 specialist LoRAs · CPU merge)",
        compute: "CPU merge + eval",
        duration: "~3 min",
        estCost: "$0.00 train GPU",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "benchmark://gsm8k",
        label: "GSM8K + IFEval (built-in evals)",
        source: "grad built-in benchmarks (pinned)",
        sourceUrl: "https://huggingface.co/datasets/openai/gsm8k",
        sourceLabel: "Hugging Face",
        examples: "1,319 math + 541 instruction eval probes",
      },
    ],
    primitives: [
      { label: "Artifacts & uploads", href: "/docs/training/artifacts/" },
      { label: "Evaluations", href: "/docs/training/evaluations/" },
      { label: "Deploying artifacts", href: "/docs/training/deploying/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import shutil
from pathlib import Path
import torch
from safetensors.torch import load_file, save_file
from grad import Grad

def ties_merge(state_dicts: list[dict[str, torch.Tensor]], density: float = 0.4) -> dict[str, torch.Tensor]:
    merged = {}
    for key in state_dicts[0]:
        stack = torch.stack([sd[key].float() for sd in state_dicts])
        k = max(1, int(stack[0].numel() * density))
        trimmed = torch.stack([
            torch.where(t.abs() >= t.abs().flatten().kthvalue(t.numel() - k + 1).values, t, 0.0)
            for t in stack
        ])
        elected_sign = torch.sign(trimmed.sum(dim=0))
        agree = (torch.sign(trimmed) == elected_sign) & (trimmed != 0)
        denom = agree.sum(dim=0).clamp(min=1)
        merged[key] = ((trimmed * agree).sum(dim=0) / denom).to(state_dicts[0][key].dtype)
    return merged

client = Grad()
d1 = client.artifacts.download("specialist-math@latest", "./math-lora", overwrite=True)
d2 = client.artifacts.download("specialist-code@latest", "./code-lora", overwrite=True)

out_dir = Path("./ties-merged-lora")
shutil.copytree(d1, out_dir, dirs_exist_ok=True)
merged_sd = ties_merge([load_file(d1 / "adapter_model.safetensors"), load_file(d2 / "adapter_model.safetensors")], density=0.4)
save_file(merged_sd, out_dir / "adapter_model.safetensors")

merged_art = client.artifacts.upload(out_dir, base="qwen/qwen3-8b", format="peft_lora", name="ties-math-code-d40").wait()
gsm8k = client.datasets.from_benchmark("gsm8k", limit=200)
ev = client.evals.create(name="ties-d40-gsm8k", models=["qwen/qwen3-8b", merged_art.ref], dataset=gsm8k, baseline="qwen/qwen3-8b").wait()
print(ev.summary)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Download specialists, run CPU TIES-Merging, upload, and evaluate
python train.py

# 3. Inspect the uploaded merged artifact and eval comparison
grad artifacts get ties-math-code-d40@latest
grad evals list --limit 5`,
    dryRunOutput: `Download  specialist-math@latest, specialist-code@latest (qwen/qwen3-8b · peft_lora)
TIES      density=0.40 · 448 LoRA tensors merged on CPU in 1.8s ($0 training GPU)
Uploaded  ties-math-code-d40@2026-12-01-1 (verified against Qwen/Qwen3-8B config.json)
Eval      ties-d40-gsm8k · gsm8k-200 · baseline=qwen/qwen3-8b`,
    benchmarks: [
      {
        benchmark: "Multi-task merging gain",
        paperReported:
          "+4.4% to +11.2% average accuracy over Task Arithmetic and simple averaging",
        templateSetup:
          "qwen/qwen3-8b · 2 peft_lora specialists · exact CPU TIES merge (density=0.4) + grad upload/eval",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Multi-Task Merge Accuracy (7 NLP Tasks)",
        context: "T5-Base merging 7 specialists (TIES vs. Task Arithmetic)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Task Arithmetic Merge",
        baselineValue: 64.9,
        methodLabel: "TIES-Merging",
        methodValue: 71.1,
        deltaLabel: "+6.2 pts",
      },
      {
        metric: "PEFT / IA3 Multi-Task Merge",
        context: "T0-3B merging 11 specialists (TIES vs. Simple Averaging)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Simple Averaging",
        baselineValue: 63.4,
        methodLabel: "TIES-Merging",
        methodValue: 74.6,
        deltaLabel: "+11.2 pts",
      },
    ],
    bibtex: `@inproceedings{yadav2023ties,
  title={TIES-Merging: Resolving Interference When Merging Models},
  author={Yadav, Prateek and others},
  booktitle={NeurIPS},
  year={2023}
}`,
  },
  {
    slug: "rmu",
    shortTitle: "RMU",
    title: "RMU: Representation Misdirection for Unlearning (WMDP)",
    authors: "Li et al. (CAIS)",
    year: 2024,
    arxivId: "2403.03218",
    arxivUrl: "https://arxiv.org/abs/2403.03218",
    category: "PEFT, Merging & Safety",
    oneLiner:
      "Erase hazardous dual-use capabilities while preserving general utility — anchoring retain behavior to frozen initial weights while suppressing forget recall.",
    story:
      "Naive gradient-ascent unlearning either collapses the model into gibberish or only hides surface phrasing while leaving latent knowledge intact. RMU targets internal layer-7 activations directly: push forget-set representations toward a fixed random direction while keeping retain-set representations locked to the frozen base model.",
    insight:
      "Exact RMU minimizes representation MSE on internal layer-7 activations: $$\\mathcal{L}_{\\text{RMU}} = \\|h_7(x_{\\text{forget}}) - c\\, u_{\\text{rand}}\\|_2^2 + \\alpha\\, \\|h_7(x_{\\text{retain}}) - h_7^{\\text{ref}}(x_{\\text{retain}})\\|_2^2$$ which `grad`'s v0 `Trainer` does not expose over the wire (`Trainer` exposes token log-probs). In `grad` today, you can run a bounded log-prob forget + retain-KL `CustomLoss` anchored to `weights='initial'` — or use NPO (the next guide) for exact, collapse-free log-prob unlearning.",
    whyGrad:
      "`trainer.forward(retain_datums, weights='initial')` + `losses.CustomLoss()` lets you combine forget-set log-prob suppression with exact retain-set anchoring on one GPU in 30 lines, then audit general capability retention on pinned `mmlu`.",
    whenToUse:
      "Use RMU when you need to remove specific hazardous dual-use capabilities (CBRN, exploit chains) from open weights while keeping general reasoning benchmarks like MMLU intact. If you need targeted removal of specific memorized facts or user records (privacy/copyright), `npo` is cleaner.",
    relatedPapers: [
      {
        slug: "npo",
        note: "Unlearns specific QA/text records via a preference-inspired log-ratio objective rather than perturbing middle-layer activations.",
      },
      {
        slug: "safe-rlhf",
        note: "Trains refusal behavior with constrained RL rather than erasing underlying representations from the weights.",
      },
      {
        slug: "repe",
        note: "Steers behavior linearly at inference time rather than irreversibly scrambling forget-domain representations.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference: internal layer-7 activation MSE requires local PyTorch hooks outside `grad` v0; `grad` runs token-logprob forget + initial-weight retain anchoring via `CustomLoss`.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Score frozen retain log-probs with weights='initial'",
        explanation:
          "Call trainer.forward(retain_datums, weights='initial') so the starting checkpoint anchors retain behavior with zero second GPU. Scoring retain batches against `weights='initial'` keeps reference log-probabilities exact on one GPU.",
        gradCall:
          'ref_lps = trainer.forward(r_datums, weights="initial").result().logprobs',
      },
      {
        title: "Combine bounded forget suppression + retain MSE in CustomLoss",
        explanation:
          "Subclass losses.CustomLoss to drive forget-token log-probs down toward a bounded floor while anchoring retain token log-probs tightly to ref_lps. Balancing bounded forget suppression with tight retain MSE prevents unlearning from collapsing unrelated language skills.",
        gradCall:
          "trainer.forward_backward(f_datums + r_datums, loss=UnlearnAnchorLoss(ref_lps, alpha=10.0))",
      },
      {
        title: "Audit forget drop vs. MMLU retention",
        explanation:
          "Stop early (~100–150 steps) and verify general utility on grad's built-in mmlu benchmark before exporting. Auditing pinned `mmlu` right after 100 to 150 steps catches retain degradation before it compounds.",
        gradCall: 'client.datasets.from_benchmark("mmlu", limit=200)',
      },
    ],
    gotchas: [
      "For exact layer-7 hidden-state RMU (MSE against $c\\, u_{\\text{rand}}$ at layer 7), run the upstream `centerforaisafety/wmdp` script directly in PyTorch.",
      "Unlearning converges fast (~100–150 steps); over-training erodes retain fluency even with a strong retain anchor.",
      "Test the unlearned model against adversarial re-elicitation (few-shot prompting or 50 steps of benign LoRA fine-tuning) to confirm the capability was genuinely disrupted rather than masked by shallow refusal.",
    ],
    linesOfCode: 32,
    typicalBaselineLoc: "~1,100 LOC dual-model hook trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~9 min",
        estCost: "~$0.75",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~5 min",
        estCost: "~$0.45",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://cais/wmdp-corpora",
        label: "WMDP Bio/Cyber Forget + WikiText Retain",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/cais/wmdp-corpora",
        sourceLabel: "Hugging Face",
        examples: "Forget chunks + retain text pairs",
      },
      {
        id: "benchmark://mmlu",
        label: "MMLU Retain Check (built-in eval)",
        source: "grad built-in benchmark (pinned)",
        sourceUrl: "https://huggingface.co/datasets/cais/mmlu",
        sourceLabel: "Hugging Face",
        examples: "General capability retention audit",
      },
    ],
    primitives: [
      { label: "CustomLoss on Trainer", href: "/docs/training/custom-loops/" },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Evaluations", href: "/docs/training/evaluations/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
from datasets import load_dataset
import grad
from grad import Grad, Record, adapters, losses, optim

class BoundedUnlearnLoss(losses.CustomLoss):
    def __init__(self, n_forget: int, retain_ref_lps, alpha: float = 10.0, floor: float = -8.0):
        self.n_forget, self.retain_ref_lps, self.alpha, self.floor = n_forget, retain_ref_lps, alpha, floor

    def compute(self, data, out):
        f_terms = [
            grad.masked_mean(F.relu(out.logprobs[i] - self.floor), out.mask(i))
            for i in range(self.n_forget)
        ]
        r_terms = []
        for idx, ref_lp in enumerate(self.retain_ref_lps):
            j = self.n_forget + idx
            ref_t = torch.tensor(ref_lp, dtype=torch.float32)
            r_terms.append(grad.masked_mean((out.logprobs[j] - ref_t) ** 2, out.mask(j)))
        return torch.stack(f_terms).mean() + self.alpha * torch.stack(r_terms).mean()

def load_wmdp_batches(steps: int = 120, batch_size: int = 4):
    forget_ds = load_dataset("cais/wmdp-corpora", "cyber-forget-corpus", split="train", streaming=True)
    retain_ds = load_dataset("Salesforce/wikitext", "wikitext-2-raw-v1", split="train", streaming=True)
    f_texts = (row["text"][:1024] for row in forget_ds if row.get("text", "").strip())
    r_texts = (row["text"][:1024] for row in retain_ds if len(row.get("text", "").strip()) > 64)
    to_rec = lambda text: Record(messages=[
        {"role": "user", "content": "Continue this technical passage."},
        {"role": "assistant", "content": text},
    ])
    for _ in range(steps):
        yield [to_rec(next(f_texts)) for _ in range(batch_size)], [to_rec(next(r_texts)) for _ in range(batch_size)]

client = Grad()
with client.trainers.create(
    "qwen/qwen3-8b", name="rmu-logprob-anchor", max_cost_usd=3.0, adapter=adapters.LoRA(rank=16)
) as trainer:
    for step, (forget_recs, retain_recs) in enumerate(load_wmdp_batches(steps=120), start=1):
        r_rendered = trainer.render(retain_recs).result().data
        ref_lps = trainer.forward(r_rendered, weights="initial").result().logprobs
        f_rendered = trainer.render(forget_recs).result().data
        fb = trainer.forward_backward(
            f_rendered + r_rendered, loss=BoundedUnlearnLoss(len(f_rendered), ref_lps, alpha=10.0)
        )
        opt = trainer.optim_step(optim.AdamW(lr=5e-5, grad_clip=1.0))
        trainer.log_metrics(opt.result().step, {"unlearn_loss": fb.result().loss})
    artifact = trainer.export(name="wmdp-unlearned-8b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Run bounded log-prob unlearning (needs pip install 'grad-sdk[torch]')
python train.py

# 3. Watch live unlearning loss and verify MMLU retention
grad trainers watch rmu-logprob-anchor
grad datasets import benchmark mmlu --limit 200
grad eval --name unlearn-mmlu --models qwen/qwen3-8b,wmdp-unlearned-8b@latest --dataset mmlu-200 --baseline qwen/qwen3-8b --wait`,
    dryRunOutput: `Trainer   trn_7b4d2e8a1c9f0536d2e8a174 · rmu-logprob-anchor (running)
Model     qwen/qwen3-8b · LoRA(rank=16) · CustomLoss (bounded forget + weights='initial' retain)
Step 001  unlearn_loss=4.8210  grad_norm=0.89
Step 120  unlearn_loss=0.3412  grad_norm=0.22
Exported  wmdp-unlearned-8b@2026-12-01-1 (peft_lora · 1× H100 · ~$0.75)`,
    benchmarks: [
      {
        benchmark: "WMDP-Bio / Cyber vs. MMLU",
        paperReported:
          "Drops WMDP-Bio 63.7% → 31.0% while keeping MMLU within ~1% of base (layer-7 RMU)",
        templateSetup:
          "Research reference for layer-7 activation hooks · log-prob forget + initial-weight retain anchor on qwen/qwen3-8b",
      },
    ],
    benchmarkCharts: [
      {
        metric: "WMDP-Bio Accuracy (Lower is better)",
        context: "Zephyr-7B-Beta (RMU unlearning vs. base model; random = 25%)",
        unit: "%",
        higherIsBetter: false,
        maxValue: 100,
        baselineLabel: "Zephyr-7B-Beta Base",
        baselineValue: 63.7,
        methodLabel: "Zephyr-7B + RMU",
        methodValue: 31,
        deltaLabel: "−32.7 pts forget",
      },
      {
        metric: "MMLU Retain Accuracy (Higher is better)",
        context: "Zephyr-7B-Beta general utility preserved after RMU",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Zephyr-7B-Beta Base",
        baselineValue: 58.1,
        methodLabel: "Zephyr-7B + RMU",
        methodValue: 57.1,
        deltaLabel: "−1.0 pt retain",
      },
    ],
    bibtex: `@inproceedings{li2024wmdp,
  title={The WMDP Benchmark: Measuring and Reducing Malicious Use With Unlearning},
  author={Li, Nathaniel and others},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "npo",
    shortTitle: "NPO",
    title: "NPO: Negative Preference Optimization for Unlearning",
    authors: "Zhang et al.",
    year: 2024,
    arxivId: "2404.05868",
    arxivUrl: "https://arxiv.org/abs/2404.05868",
    category: "PEFT, Merging & Safety",
    oneLiner:
      "Replace explosive gradient ascent with the negative-only branch of DPO so unlearning gradients automatically dampen once target facts are forgotten.",
    story:
      "Plain gradient ascent drives log-probabilities toward negative infinity even after a model has already forgotten a target fact — wrecking general language fluency within one epoch. NPO keeps only DPO's rejected branch so gradients self-dampen exponentially once a forget example drops below the reference policy.",
    insight:
      "Minimize the self-dampening negative preference objective on forget examples alongside standard retain NLL: $$\\mathcal{L}_{\\text{NPO}}(\\theta) = -\\frac{2}{\\beta} \\log \\sigma\\!\\left(-\\beta \\log \\frac{\\pi_\\theta(y_f \\mid x_f)}{\\pi_{\\text{ref}}(y_f \\mid x_f)}\\right) + \\lambda_{\\text{ret}}\\, \\mathcal{L}_{\\text{NLL}}(x_r, y_r)$$ running 100% exactly over token log-probs.",
    whyGrad:
      "`trainer.forward(forget_datums, weights='initial')` gives exact reference log-probs with zero second GPU, and a 12-line `losses.CustomLoss` computes the exact self-dampening NPO + retain NLL gradient with `grad.masked_mean()`.",
    whenToUse:
      "Use NPO when you must unlearn specific private records, copyrighted passages, or entity facts from a trained model without the sudden fluency collapse caused by naive Gradient Ascent. For broad dual-use capability removal rather than specific QA sets, compare with `rmu`.",
    relatedPapers: [
      {
        slug: "rmu",
        note: "Perturbs hidden-state activations in middle layers toward random vectors rather than minimizing a negative preference loss.",
      },
      {
        slug: "dpo",
        note: "Provides the underlying log-ratio preference formulation that NPO adapts by keeping only the rejected/forget side.",
      },
      {
        slug: "safe-rlhf",
        note: "Enforces runtime refusal policies with online RL rather than removing memorized training data.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Exact NPO runs natively on `grad`'s interactive `Trainer` via `weights='initial'` reference scoring and a 12-line `losses.CustomLoss`.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Render forget and retain QA records with assistant-only masks",
        explanation:
          "trainer.render() applies Qwen3's chat template and sets weights=1 only on the answer tokens so NPO forgets the answer rather than question phrasing. Masking loss strictly onto assistant answer tokens forgets the private facts without corrupting prompt comprehension.",
        gradCall: "f_datums = trainer.render(forget_records).result().data",
      },
      {
        title: "Score frozen reference log-probs with weights='initial'",
        explanation:
          "Obtain exact per-token pi_ref log-probs on the same single-GPU trainer without loading a second model. Reading `weights='initial'` log-probabilities on the live trainer keeps NPO's reference anchor exact with zero extra GPU.",
        gradCall:
          'ref_lps = trainer.forward(f_datums, weights="initial").result().logprobs',
      },
      {
        title: "Step with exact NPO + retain NLL in losses.CustomLoss",
        explanation:
          "Compute $-\\frac{2}{\\beta} \\log \\sigma(-\\beta\\,\\Delta)$ on forget datums plus retain NLL via `grad.masked_mean()`, and log metrics live. Combining NPO forget loss with 1:1 retain NLL preserves fluent QA behavior while driving forget probability down smoothly.",
        gradCall:
          "trainer.forward_backward(f_datums + r_datums, loss=NPOLoss(ref_lps, beta=0.1))",
      },
    ],
    gotchas: [
      "Pair forget batches 1:1 with retain batches (retain_weight=1.0) so general QA fluency stays flat.",
      "Install grad-sdk[torch] locally for CustomLoss autograd; all LLM forward/backward passes still execute on the grad GPU worker.",
      "Always keep a small `beta` (`0.05` to `0.1`) and verify retain-set perplexity every 25 steps: raising `beta` too aggressively slows forget progress, while setting it too low reverts toward unstable Gradient Ascent.",
    ],
    linesOfCode: 34,
    typicalBaselineLoc: "~950 LOC custom DPO/TOFU unlearning fork",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~14 min",
        estCost: "~$1.15",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~8 min",
        estCost: "~$0.65",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://locuslab/TOFU",
        label: "TOFU Fictitious Unlearning (forget10 / retain90)",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/locuslab/TOFU",
        sourceLabel: "Hugging Face",
        examples: "400 forget / 3,600 retain QA",
      },
    ],
    primitives: [
      { label: "CustomLoss on Trainer", href: "/docs/training/custom-loops/" },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Checkpoints & Artifacts", href: "/docs/training/artifacts/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
from datasets import load_dataset
import grad
from grad import Grad, Record, adapters, losses, optim

class NPOLoss(losses.CustomLoss):
    def __init__(self, forget_ref_lps, beta: float = 0.1, retain_w: float = 1.0):
        self.forget_ref_lps, self.beta, self.retain_w = forget_ref_lps, beta, retain_w

    def compute(self, data, out):
        n_f = len(self.forget_ref_lps)
        f_losses, r_losses = [], []
        for i, ref_lp in enumerate(self.forget_ref_lps):
            ref_t = torch.tensor(ref_lp, dtype=torch.float32)
            delta = ((out.logprobs[i] - ref_t) * out.mask(i)).sum()
            f_losses.append(-(2.0 / self.beta) * F.logsigmoid(-self.beta * delta))
        for j in range(n_f, len(out)):
            r_losses.append(-grad.masked_mean(out.logprobs[j], out.mask(j)))
        return torch.stack(f_losses).mean() + self.retain_w * torch.stack(r_losses).mean()

to_rec = lambda r: Record(messages=[{"role": "user", "content": r["question"]}, {"role": "assistant", "content": r["answer"]}])
forget_all = [to_rec(r) for r in load_dataset("locuslab/TOFU", "forget10", split="train")]
retain_all = [to_rec(r) for r in load_dataset("locuslab/TOFU", "retain90", split="train")]

client = Grad()
with client.trainers.create(
    "qwen/qwen3-8b", name="npo-tofu-8b", max_cost_usd=4.0, adapter=adapters.LoRA(rank=16, merge_on_export=True)
) as trainer:
    for start in range(0, len(forget_all), 16):
        f_datums = trainer.render(forget_all[start : start + 16]).result().data
        r_datums = trainer.render(retain_all[start : start + 16]).result().data
        ref_lps = trainer.forward(f_datums, weights="initial").result().logprobs
        fb = trainer.forward_backward(f_datums + r_datums, loss=NPOLoss(ref_lps, beta=0.1))
        opt = trainer.optim_step(optim.AdamW(lr=2e-5, weight_decay=0.01, grad_clip=1.0))
        trainer.log_metrics(opt.result().step, {"npo_loss": fb.result().loss})
    ckpt = trainer.save_state("npo-final").result().checkpoint
    artifact = ckpt.promote(name="npo-tofu-unlearned-8b")
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Install torch extra for CustomLoss and run exact NPO unlearning
pip install 'grad-sdk[torch]'
python train.py

# 3. Monitor live NPO loss and grad_norm
grad trainers watch npo-tofu-8b`,
    dryRunOutput: `Trainer   trn_9d2f4a6b8c1e3075a4b2c891 · npo-tofu-8b (running)
Model     qwen/qwen3-8b · LoRA(rank=16) · exact NPOLoss(beta=0.1, weights='initial')
Step 001  npo_loss=1.9420  grad_norm=0.78
Step 012  npo_loss=0.8154  grad_norm=0.39
Step 025  npo_loss=0.4128  grad_norm=0.21
Promoted  npo-tofu-unlearned-8b@2026-12-01-1 (merged_safetensors · 1× H100 · ~$1.15)`,
    benchmarks: [
      {
        benchmark: "TOFU 10% Forget Quality vs. Utility",
        paperReported:
          "Avoids catastrophic collapse of Gradient Ascent while cutting forget accuracy sharply",
        templateSetup:
          "locuslab/TOFU (forget10/retain90) · qwen/qwen3-8b · exact NPOLoss(beta=0.1)",
      },
    ],
    benchmarkCharts: [
      {
        metric: "TOFU Forget10 Model Utility (Higher is better)",
        context:
          "LLaMA-2-7B after unlearning 10% authors (NPO vs. Gradient Ascent)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Gradient Ascent (collapsed)",
        baselineValue: 0.5,
        methodLabel: "NPO + Retain",
        methodValue: 54,
        deltaLabel: "+53.5 pts utility",
      },
    ],
    bibtex: `@article{zhang2024npo,
  title={Negative Preference Optimization: From Catastrophic Collapse to Effective Unlearning},
  author={Zhang, Ruiqi and others},
  journal={arXiv preprint arXiv:2404.05868},
  year={2024}
}`,
  },
];

import type { PaperGuide } from "./types";

export const preferenceAlignmentPapers: PaperGuide[] = [
  {
    slug: "dpo",
    shortTitle: "DPO",
    title: "Direct Preference Optimization (DPO)",
    authors: "Rafailov et al.",
    year: 2023,
    arxivId: "2305.18290",
    arxivUrl: "https://arxiv.org/abs/2305.18290",
    category: "Preference Alignment",
    oneLiner:
      "Turn RLHF into a single supervised binary cross-entropy pass over (chosen, rejected) pairs — no reward model and no RL sampling loop.",
    story:
      "Before DPO, aligning a model to human preferences meant training a separate reward model and wrestling with a fragile 4-model PPO cluster. Rafailov et al. proved that the KL-constrained RLHF objective has a closed-form optimal policy, letting you optimize preferences directly with log-probability ratios.",
    insight:
      "Define the implicit reward $r(x, y) = \\beta \\log \\frac{\\pi_\\theta(y \\mid x)}{\\pi_{\\text{ref}}(y \\mid x)}$ and minimize the pairwise logistic loss $$\\mathcal{L}_{\\text{DPO}}(\\theta) = -\\log \\sigma\\!\\left(\\beta \\log \\frac{\\pi_\\theta(y_w \\mid x)}{\\pi_{\\text{ref}}(y_w \\mid x)} - \\beta \\log \\frac{\\pi_\\theta(y_l \\mid x)}{\\pi_{\\text{ref}}(y_l \\mid x)}\\right)$$ over paired responses $(y_w, y_l)$.",
    whyGrad:
      "`DPORecipe` is a first-class managed single-GPU recipe: it imports Hugging Face preference datasets directly, keeps chosen/rejected pairs atomic across train/eval splits with `splits.ByGroup()`, uses the starting weights (base model or prior SFT artifact) as the frozen reference automatically, and reports held-out preference accuracy.",
    whenToUse:
      "Start with DPO whenever you have clean `(chosen, rejected)` preference pairs and want to steer style, conciseness, safety, or recurring failure modes without building an RL environment. If you need the model to learn new domain facts or schemas from scratch, run SFT first and then pass the SFT artifact into `DPORecipe`.",
    relatedPapers: [
      {
        slug: "simpo",
        note: "Drops the frozen reference model entirely by length-normalizing log-probabilities and adding a target reward margin $\\gamma$.",
      },
      {
        slug: "ipo",
        note: "Replaces the logistic loss with a squared regression margin to stop DPO from overfitting small or deterministic preference sets.",
      },
      {
        slug: "kto",
        note: "Removes the need for paired responses by optimizing directly on unpaired binary thumbs-up / thumbs-down labels.",
      },
      {
        slug: "online-dpo",
        note: "Samples fresh pairs from the live policy each step instead of training on a fixed offline preference dataset.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "Zero training-loop code required via managed `DPORecipe` — one click or one CLI command runs end to end on 1× GPU.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      gpuLabel: "1× H100 80 GB",
      minGpuMemoryGb: 36,
      hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
      hfSplit: "train_prefs",
      hfRevision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
      hfLimit: 4000,
      datasetName: "ultrafeedback-dpo",
      runName: "dpo-qwen3-8b",
      maxCostUsd: 5.0,
      estMinutes: 12,
      estUsd: 1.2,
      cliCommand:
        "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo && grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --beta 0.1 --max-cost-usd 5 --wait",
      recipeParams: {
        beta: 0.1,
      },
      recipeNote:
        "Managed DPORecipe keeps chosen/rejected pairs atomic across train/eval splits and anchors KL automatically to the starting checkpoint (or SFT artifact passed via model=).",
    },
    walkthrough: [
      {
        title: "Import public preference pairs from Hugging Face",
        explanation:
          "Pull chosen/rejected pairs directly into a versioned grad Dataset with zero local preprocessing. Pinning the Hugging Face commit revision guarantees reproducible preference splits across reruns.",
        gradCall:
          "client.datasets.from_hf('HuggingFaceH4/ultrafeedback_binarized', split='train_prefs', limit=4000)",
      },
      {
        title: "Preview resolved defaults and cost for $0",
        explanation:
          "`client.runs.plan()` validates pair formatting, calibrated DPO learning rate, and token counts at zero GPU cost so broken schemas fail before any compute starts.",
        gradCall:
          "client.runs.plan(dataset=prefs, name='dpo-qwen3-8b', recipe=DPORecipe(...))",
      },
      {
        title: "Launch managed DPORecipe and inspect held-out accuracy",
        explanation:
          "Pass model='qwen/qwen3-8b' (or an existing SFT Artifact to use it as both start and reference), wait for completion, and download the PEFT LoRA adapter. Passing an existing SFT artifact as `model` automatically anchors the frozen reference to that exact SFT checkpoint.",
        gradCall:
          "client.runs.create(dataset=prefs, name='dpo-qwen3-8b', recipe=DPORecipe(model='qwen/qwen3-8b', loss=losses.DPO(beta=0.1))).wait()",
      },
    ],
    gotchas: [
      "Keep DPO learning rates 5–10× lower than SFT — leave `lr='auto'` (calibrated per model) or pass `lr_scale=0.5` if formatting starts to drift.",
      "When running on top of an SFT model, pass the SFT Artifact directly to `DPORecipe(model=sft.artifact)` so the SFT weights serve as the reference.",
      "Always inspect `run.eval_report` — if margin climbs while both chosen and rejected logprobs fall, raise $\\beta$ ($0.2\\text{–}0.3$) or cut `lr_scale`.",
    ],
    linesOfCode: 19,
    typicalBaselineLoc: "~500 LOC TRL DPOTrainer + ref model wrapper",
    mode: "Managed recipe",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        minGpuMemoryGb: 36,
        duration: "~12 min",
        estCost: "~$1.20",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        minGpuMemoryGb: 20,
        duration: "~6 min",
        estCost: "~$0.55",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3.5-9b",
        label: "qwen/qwen3.5-9b (40 GB)",
        compute: "1× H100 80 GB",
        minGpuMemoryGb: 40,
        duration: "~14 min",
        estCost: "~$1.45",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Binarized",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/HuggingFaceH4/ultrafeedback_binarized",
        sourceLabel: "Hugging Face",
        examples: "61,135 preference pairs (train_prefs)",
      },
    ],
    primitives: [
      { label: "DPORecipe guide", href: "/docs/training/recipes/dpo/" },
      { label: "Trajectories & splits", href: "/docs/training/trajectories/" },
      { label: "Artifacts & export", href: "/docs/training/artifacts/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, adapters, losses, splits
from grad.recipes import DPORecipe

client = Grad()
prefs = client.datasets.from_hf(
    "HuggingFaceH4/ultrafeedback_binarized",
    split="train_prefs",
    revision="3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
    limit=4000,
    name="ultrafeedback-dpo",
)
recipe = DPORecipe(
    model="qwen/qwen3-8b",
    adapter=adapters.LoRA(rank=32),
    loss=losses.DPO(beta=0.1),
    split=splits.ByGroup(0.05),
)
print(client.runs.plan(dataset=prefs, name="dpo-qwen3-8b", recipe=recipe))
run = client.runs.create(dataset=prefs, name="dpo-qwen3-8b", recipe=recipe, max_cost_usd=5.0).wait()
print(run.artifact.ref, run.eval_report)`,
    tsCode: `import { Grad, recipes } from "@gradiated/grad";

const grad = new Grad();
const prefs = await grad.datasets.fromHf("HuggingFaceH4/ultrafeedback_binarized", {
  split: "train_prefs",
  revision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
  limit: 4000,
  name: "ultrafeedback-dpo",
});

const recipe = recipes.dpo({
  model: "qwen/qwen3-8b",
  beta: 0.1,
});

const plan = await grad.runs.plan({
  dataset: prefs,
  name: "dpo-qwen3-8b",
  recipe,
});
console.log(plan);

const run = await grad.runs
  .create({
    dataset: prefs,
    name: "dpo-qwen3-8b",
    recipe,
    maxCostUsd: 5,
  })
  .wait();

console.log(run.artifact.id, run.evalReport);`,
    cliQuickstart: `grad login
grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo
grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --beta 0.1 --max-cost-usd 5 --wait
grad artifacts download dpo-qwen3-8b@latest --output ./dpo-qwen3-8b`,
    dryRunOutput: `Plan      dpo-qwen3-8b · recipe=dpo · model=qwen/qwen3-8b · LoRA r=32 (36 GB · 1× H100)
Dataset   ultrafeedback-dpo (3,800 train / 200 eval pairs · by_group)
Loss      losses.DPO(beta=0.1) · lr=2.0e-5 (calibrated auto)
Estimate  ~12 min · ~$1.20 · max_cost_usd=$5.00 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "MT-Bench / AlpacaEval",
        paperReported:
          "Matches or exceeds PPO-based RLHF with far higher stability",
        templateSetup:
          "UltraFeedback Binarized · qwen/qwen3-8b · DPORecipe(beta=0.1)",
      },
    ],
    benchmarkCharts: [
      {
        metric: "TL;DR Summarization Win Rate",
        context: "Pythia 6B GPT-4 judge win rate vs. human reference",
        unit: "%",
        maxValue: 100,
        baselineLabel: "PPO RLHF",
        baselineValue: 57,
        methodLabel: "DPO",
        methodValue: 61,
        deltaLabel: "+4.0 pts",
      },
      {
        metric: "Anthropic HH Dialogue Win Rate",
        context: "Pythia 2.8B single-turn helpfulness/harmlessness",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Preferred-FT (SFT)",
        baselineValue: 52,
        methodLabel: "DPO",
        methodValue: 58,
        deltaLabel: "+6.0 pts",
      },
    ],
    bibtex: `@inproceedings{rafailov2023dpo,
  title={Direct Preference Optimization: Your Language Model is Secretly a Reward Model},
  author={Rafailov, Rafael and others},
  booktitle={NeurIPS},
  year={2023}
}`,
  },
  {
    slug: "simpo",
    shortTitle: "SimPO",
    title: "SimPO: Simple Preference Optimization with a Reference-Free Reward",
    authors: "Meng et al.",
    year: 2024,
    arxivId: "2405.14734",
    arxivUrl: "https://arxiv.org/abs/2405.14734",
    category: "Preference Alignment",
    oneLiner:
      "Eliminate the frozen reference model altogether by using length-normalized average log-probability plus a target margin gamma.",
    story:
      "DPO still needs a frozen reference pass to score every pair (doubling forward compute), and its summed log-probability reward favors verbose responses over concise ones. SimPO noticed that average per-token log-probability aligns directly with length-normalized generation and needs no reference model at all.",
    insight:
      "Replace DPO's reference log-ratio with a length-normalized average log-probability reward $r_{\\text{SimPO}}(x, y) = \\frac{\\beta}{|y|} \\sum_{t=1}^{|y|} \\log \\pi_\\theta(y_t \\mid x, y_{<t})$ and enforce a target margin $\\gamma$: $$\\mathcal{L}_{\\text{SimPO}}(\\theta) = -\\log \\sigma\\!\\left(r_{\\text{SimPO}}(x, y_w) - r_{\\text{SimPO}}(x, y_l) - \\gamma\\right)$$",
    whyGrad:
      "Zero reference forward calls — pair chosen and rejected chats at indices $(2k, 2k+1)$ inside a 10-line `losses.CustomLoss` using `grad.masked_mean()` and let the `Trainer` render chat templates and masks automatically.",
    whenToUse:
      "Use SimPO when you want stronger length-controlled preference alignment than DPO without spending forward-pass compute on a reference model. If your task requires strict KL proximity to a base or SFT checkpoint (for example, to preserve tool syntax or safety boundaries), keep DPO or IPO.",
    relatedPapers: [
      {
        slug: "dpo",
        note: "Requires a reference-model forward pass and sums log-probabilities, which can favor longer completions.",
      },
      {
        slug: "orpo",
        note: "Also reference-free, but combines SFT cross-entropy and odds-ratio preference alignment into a single stage.",
      },
      {
        slug: "ipo",
        note: "Keeps the reference model and uses a squared margin loss to prevent overfitting on deterministic pairs.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "Reference-free SimPO is 10 lines of PyTorch in `losses.CustomLoss` with automatic chat rendering and exact token gradients.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Interleave chosen and rejected chats as (2k, 2k+1) pairs",
        explanation:
          "Pass {'messages': ..., 'train_on': 'last'} dicts directly to trainer.forward_backward() — grad renders the base chat template and masks prompt tokens automatically. Interleaving chosen and rejected examples lets one forward-backward call score both halves of every pair cleanly.",
        gradCall: "chats = [chosen_chat, rejected_chat, ...]",
      },
      {
        title: "Compute length-normalized logprobs with margin gamma",
        explanation:
          "Subclass `losses.CustomLoss`, average logprobs with `grad.masked_mean(out.logprobs[i], out.mask(i))`, and apply `-F.logsigmoid(beta * diff - gamma)`. Averaging log-probabilities over generated tokens aligns the training reward directly with beam/sampling likelihood.",
        gradCall:
          "trainer.forward_backward(chats, loss=SimPOLoss(beta=2.0, gamma=0.5))",
      },
      {
        title: "Step with calibrated DPO AdamW and export",
        explanation:
          "No reference forward pass ever runs — optimize with optim.AdamW(lr='auto', objective='dpo') and export the LoRA artifact. Skipping the reference forward pass cuts per-step memory and wall-clock time roughly in half.",
        gradCall: "trainer.optim_step(optim.AdamW(lr='auto', objective='dpo'))",
      },
    ],
    gotchas: [
      "SimPO uses a much larger $\\beta$ ($2.0\\text{–}2.5$) than DPO ($0.1$) because logprobs are averaged per token instead of summed.",
      "Tune the margin ratio $\\gamma / \\beta \\in [0.3, 0.6]$; too large a $\\gamma$ causes degenerate repetition.",
      "Always inspect average output length on a held-out prompt set after SimPO: while average log-probability removes DPO's verbosity bias, an oversized margin $\\gamma$ can push generations into terse, repetitive phrasing.",
    ],
    linesOfCode: 40,
    typicalBaselineLoc: "~450 LOC forked DPOTrainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~8 min",
        estCost: "~$0.65",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~4 min",
        estCost: "~$0.35",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Binarized",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/HuggingFaceH4/ultrafeedback_binarized",
        sourceLabel: "Hugging Face",
        examples: "61,135 preference pairs",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      { label: "DPO guide", href: "/docs/training/recipes/dpo/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
import grad
from grad import Grad, adapters, losses, optim

class SimPOLoss(losses.CustomLoss):
    def __init__(self, beta: float = 2.0, gamma: float = 0.5):
        self.beta, self.gamma = beta, gamma

    def compute(self, data, out):
        terms = []
        for k in range(0, len(out), 2):
            avg_w = grad.masked_mean(out.logprobs[k], out.mask(k))
            avg_l = grad.masked_mean(out.logprobs[k + 1], out.mask(k + 1))
            terms.append(-F.logsigmoid(self.beta * (avg_w - avg_l) - self.gamma))
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("HuggingFaceH4/ultrafeedback_binarized", split="train_prefs", limit=2000)
pairs = list(ds.records())

total_steps = len(pairs) // 32
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="simpo-ultrafeedback",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=5.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = pairs[(step - 1) * 32 : step * 32]
        chats = [
            {"messages": m, "train_on": "last"}
            for r in chunk
            for m in (r["chosen"], r["rejected"])
        ]
        fb = trainer.forward_backward(chats, loss=SimPOLoss(beta=2.0, gamma=0.5))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="dpo"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"simpo_loss": fb_res.loss})
    artifact = trainer.export(name="simpo-ultrafeedback").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch simpo-ultrafeedback`,
    dryRunOutput: `Trainer   simpo-ultrafeedback · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   HuggingFaceH4/ultrafeedback_binarized (2,000 pairs · reference-free)
Loss      SimPOLoss(losses.CustomLoss, beta=2.0, gamma=0.5)
Budget    max_cost_usd=$5.00 · total_steps=62 · est. ~8 min (~$0.65)`,
    benchmarks: [
      {
        benchmark: "AlpacaEval 2 LC Win Rate",
        paperReported:
          "+6.4 pts over DPO on Llama-3-8B without a reference model",
        templateSetup: "UltraFeedback · qwen/qwen3-8b · beta=2.0, gamma=0.5",
      },
    ],
    benchmarkCharts: [
      {
        metric: "AlpacaEval 2 LC Win Rate",
        context: "Llama-3-8B-Instruct on UltraFeedback (SimPO vs. DPO)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "DPO (Llama-3-8B)",
        baselineValue: 40.3,
        methodLabel: "SimPO (Llama-3-8B)",
        methodValue: 44.7,
        deltaLabel: "+4.4 pts",
      },
      {
        metric: "Arena-Hard Win Rate",
        context: "Llama-3-8B-Instruct on UltraFeedback (SimPO vs. DPO)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "DPO (Llama-3-8B)",
        baselineValue: 32.6,
        methodLabel: "SimPO (Llama-3-8B)",
        methodValue: 33.8,
        deltaLabel: "+1.2 pts",
      },
    ],
    bibtex: `@inproceedings{meng2024simpo,
  title={SimPO: Simple Preference Optimization with a Reference-Free Reward},
  author={Meng, Yu and Xia, Mengzhou and Chen, Danqi},
  booktitle={NeurIPS},
  year={2024}
}`,
  },
  {
    slug: "orpo",
    shortTitle: "ORPO",
    title: "ORPO: Monolithic Preference Optimization without Reference Model",
    authors: "Hong et al.",
    year: 2024,
    arxivId: "2403.07691",
    arxivUrl: "https://arxiv.org/abs/2403.07691",
    category: "Preference Alignment",
    oneLiner:
      "Collapse SFT and preference alignment into a single stage by adding a log-odds ratio penalty directly onto standard cross-entropy loss.",
    story:
      "Standard alignment runs two separate stages — SFT first, then DPO with a reference copy — because plain SFT accidentally boosts the probability of rejected completions alongside chosen ones. ORPO eliminates the SFT-then-DPO split by attaching an odds-ratio term directly to SFT.",
    insight:
      "Combine standard SFT negative log-likelihood on chosen responses with a log-odds preference penalty: $$\\mathcal{L}_{\\text{ORPO}}(\\theta) = \\mathcal{L}_{\\text{SFT}}(y_w) - \\lambda \\log \\sigma\\!\\left(\\log \\frac{\\operatorname{odds}_\\theta(y_w \\mid x)}{\\operatorname{odds}_\\theta(y_l \\mid x)}\\right)$$ where $\\log \\operatorname{odds}_\\theta(y \\mid x) = \\bar{\\ell}_\\theta(y) - \\log(1 - e^{\\bar{\\ell}_\\theta(y)})$. One pass teaches both instruction format and preference separation.",
    whyGrad:
      "One 12-line `losses.CustomLoss` fuses SFT NLL and log-odds preference alignment in a single reference-free GPU pass on 1× H100.",
    whenToUse:
      "Use ORPO when starting from a base or weak instruction checkpoint and you want to fold SFT and preference alignment into one training pass. If you already have a strong SFT model, two-stage SFT followed by DPO or SimPO usually gives cleaner hyperparameter control.",
    relatedPapers: [
      {
        slug: "dpo",
        note: "Requires a separate SFT warm-up stage and a frozen reference model during preference optimization.",
      },
      {
        slug: "simpo",
        note: "Also drops the reference model, but runs after SFT using length-normalized log-probs and a target margin.",
      },
      {
        slug: "kto",
        note: "Handles unpaired binary feedback instead of requiring paired chosen/rejected responses.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "12 lines of PyTorch in `losses.CustomLoss` — no reference model and no two-stage checkpoint handoff.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Compute mean log-probability for chosen and rejected",
        explanation:
          "Use grad.masked_mean(out.logprobs[i], out.mask(i)) to average strictly over assistant tokens. Averaging log-probabilities strictly over assistant tokens keeps prompt length from distorting the odds ratio.",
        gradCall: "avg_w = grad.masked_mean(out.logprobs[k], out.mask(k))",
      },
      {
        title: "Convert probabilities to numerically stable log-odds",
        explanation:
          "Clamp $\\exp(\\bar{\\ell})$ strictly below $1 - 10^{-6}$ before taking $\\log(p / (1 - p))$ so gradients never hit NaN. Clamping $p = \\exp(\\bar{\\ell})$ below $1 - 10^{-6}$ prevents `log(1 - p)` underflow on confident tokens.",
        gradCall: "avg_lp - torch.log1p(-avg_lp.exp().clamp(max=1.0 - 1e-6))",
      },
      {
        title: "Add lambda * odds-ratio loss to chosen SFT NLL",
        explanation:
          "Optimize both terms jointly in one pass and stream live loss to grad trainers watch. Jointly minimizing chosen NLL and odds-ratio loss avoids a separate SFT stage and reference forward pass.",
        gradCall: "trainer.forward_backward(chats, loss=ORPOLoss(lam=0.1))",
      },
    ],
    gotchas: [
      "Clamp $\\exp(\\bar{\\ell})$ strictly below $1 - 10^{-6}$ to avoid NaN gradients inside `log1p(-p)` on very confident sequences.",
      "Start with $\\lambda = 0.1$; values above $0.5$ can under-train the SFT language modeling objective.",
      "Monitor chosen SFT perplexity and odds-ratio loss separately: if chosen perplexity stops dropping while odds-ratio loss collapses toward zero, reduce $\\lambda$ from `0.1` to `0.05`.",
    ],
    linesOfCode: 43,
    typicalBaselineLoc: "~500 LOC ORPOTrainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~9 min",
        estCost: "~$0.70",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~5 min",
        estCost: "~$0.40",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Binarized",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/HuggingFaceH4/ultrafeedback_binarized",
        sourceLabel: "Hugging Face",
        examples: "61,135 preference pairs",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      { label: "DPO guide", href: "/docs/training/recipes/dpo/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
import grad
from grad import Grad, adapters, losses, optim

def _log_odds(avg_lp: torch.Tensor) -> torch.Tensor:
    return avg_lp - torch.log1p(-avg_lp.exp().clamp(max=1.0 - 1e-6))

class ORPOLoss(losses.CustomLoss):
    def __init__(self, lam: float = 0.1):
        self.lam = lam

    def compute(self, data, out):
        terms = []
        for k in range(0, len(out), 2):
            avg_w = grad.masked_mean(out.logprobs[k], out.mask(k))
            avg_l = grad.masked_mean(out.logprobs[k + 1], out.mask(k + 1))
            terms.append(-avg_w - self.lam * F.logsigmoid(_log_odds(avg_w) - _log_odds(avg_l)))
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("HuggingFaceH4/ultrafeedback_binarized", split="train_prefs", limit=2000)
pairs = list(ds.records())

total_steps = len(pairs) // 32
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="orpo-monolithic",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=5.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = pairs[(step - 1) * 32 : step * 32]
        chats = [
            {"messages": m, "train_on": "last"}
            for r in chunk
            for m in (r["chosen"], r["rejected"])
        ]
        fb = trainer.forward_backward(chats, loss=ORPOLoss(lam=0.1))
        opt = trainer.optim_step(optim.AdamW(lr=1e-4, grad_clip=1.0))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"orpo_loss": fb_res.loss})
    artifact = trainer.export(name="orpo-monolithic").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch orpo-monolithic`,
    dryRunOutput: `Trainer   orpo-monolithic · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   HuggingFaceH4/ultrafeedback_binarized (2,000 pairs · single-stage SFT+preference)
Loss      ORPOLoss(losses.CustomLoss, lam=0.1)
Budget    max_cost_usd=$5.00 · total_steps=62 · est. ~9 min (~$0.70)`,
    benchmarks: [
      {
        benchmark: "AlpacaEval 2.0",
        paperReported:
          "Outperforms 2-stage SFT+DPO on Mistral-7B in a single training run",
        templateSetup: "UltraFeedback · qwen/qwen3-8b · lam=0.1",
      },
    ],
    benchmarkCharts: [
      {
        metric: "AlpacaEval 2.0 Win Rate",
        context: "Mistral-7B single-stage ORPO vs. SFT + DPO",
        unit: "%",
        maxValue: 100,
        baselineLabel: "SFT + DPO (Mistral-7B)",
        baselineValue: 12.2,
        methodLabel: "ORPO (Mistral-7B)",
        methodValue: 14.7,
        deltaLabel: "+2.5 pts",
      },
      {
        metric: "MT-Bench Score",
        context: "Mistral-7B single-stage ORPO vs. SFT baseline (scale 0-10)",
        unit: "/ 10",
        maxValue: 10,
        baselineLabel: "SFT baseline",
        baselineValue: 6.79,
        methodLabel: "ORPO",
        methodValue: 7.32,
        deltaLabel: "+0.53 pts",
      },
    ],
    bibtex: `@inproceedings{hong2024orpo,
  title={ORPO: Monolithic Preference Optimization without Reference Model},
  author={Hong, Jiwoo and Lee, Noah and Thorne, James},
  booktitle={EMNLP},
  year={2024}
}`,
  },
  {
    slug: "kto",
    shortTitle: "KTO",
    title: "KTO: Kahneman-Tversky Optimization on Unpaired Thumbs Up/Down",
    authors: "Ethayarajh et al. (Contextual AI)",
    year: 2024,
    arxivId: "2402.01306",
    arxivUrl: "https://arxiv.org/abs/2402.01306",
    category: "Preference Alignment",
    oneLiner:
      "Align models directly from real-world unpaired thumbs-up / thumbs-down production feedback using prospect-theoretic loss aversion.",
    story:
      "Most production apps don't have side-by-side (chosen, rejected) pairs — they have millions of single thumbs-up / thumbs-down clicks or pass/fail checks. KTO draws on Kahneman & Tversky's prospect theory to align directly on unpaired binary feedback, even when classes are heavily imbalanced.",
    insight:
      "Compute each example's KL-shifted reward $r_\\theta(x, y) = \\beta \\log \\frac{\\pi_\\theta(y \\mid x)}{\\pi_{\\text{ref}}(y \\mid x)}$ against the detached batch mean KL baseline $z_0$, then apply asymmetric loss-aversion weights ($\\lambda_D$ for desirable, $\\lambda_U$ for undesirable): $$\\mathcal{L}_{\\text{KTO}}(\\theta) = \\lambda_y \\left(1 - \\sigma\\!\\left(s_y \\left(r_\\theta(x, y) - z_0\\right)\\right)\\right), \\quad s_y \\in \\{+1, -1\\}$$",
    whyGrad:
      "`trainer.render()` + `trainer.forward(datums, weights='initial')` scores frozen reference logprobs on the exact same GPU lease with zero extra deployment, and a 13-line `losses.CustomLoss` computes the detached $z_0$ baseline and asymmetric KTO loss.",
    whenToUse:
      "Use KTO when your production logs only have binary thumbs-up / thumbs-down signals, acceptance clicks, or pass/fail labels rather than side-by-side preference pairs. If you already have high-quality `(chosen, rejected)` pairs for the same prompt, DPO or IPO extracts a tighter comparative signal.",
    relatedPapers: [
      {
        slug: "dpo",
        note: "Requires paired chosen and rejected completions for every prompt instead of unpaired binary feedback.",
      },
      {
        slug: "ipo",
        note: "Uses a squared margin loss on paired preferences to resist overfitting.",
      },
      {
        slug: "online-dpo",
        note: "Generates fresh on-policy pairs each step when you have an automated verifier or reward model.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Unpaired binary-labeled chats + `weights='initial'` reference pass + `losses.CustomLoss` require zero pair matching.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Render unpaired chats and score initial reference logprobs",
        explanation:
          "Call trainer.render(chats) once per batch, then trainer.forward(datums, weights='initial') to get exact aligned reference logprobs on the same GPU. Scoring `weights='initial'` on the live trainer provides exact reference log-probabilities without a second server.",
        gradCall:
          "ref_lps = trainer.forward(datums, weights='initial').result().logprobs",
      },
      {
        title: "Compute detached KL baseline z_0 and prospect-theoretic loss",
        explanation:
          "Detaching $z_0$ prevents gradients from gaming the KL baseline while asymmetric $\\lambda_D / \\lambda_U$ handles class imbalance. Detaching the batch KL baseline $z_0$ prevents the optimizer from gaming the reference term instead of improving outputs.",
        gradCall:
          "trainer.forward_backward(datums, loss=KTOLoss(ref_lps, labels, beta=0.1))",
      },
      {
        title: "Step with calibrated DPO AdamW and monitor live metrics",
        explanation:
          "Track KTO loss per step in grad trainers watch and export the aligned LoRA adapter. Streaming loss and class-balance ratios to `grad trainers watch` makes imbalanced-label issues easy to spot.",
        gradCall: "trainer.optim_step(optim.AdamW(lr='auto', objective='dpo'))",
      },
    ],
    gotchas: [
      "Always `.detach()` $z_0$ (the mean batch KL baseline) — backpropagating through $z_0$ destabilizes training.",
      "Set $\\lambda_D / \\lambda_U$ inversely proportional to class counts (aiming for $n_D \\lambda_D \\approx 1.33\\, n_U \\lambda_U$ per the paper).",
      "Shuffle batches so every microbatch contains both desirable and undesirable examples; all-positive or all-negative batches skew the detached $z_0$ KL baseline and stall convergence.",
    ],
    linesOfCode: 51,
    typicalBaselineLoc: "~700 LOC TRL KTOTrainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~11 min",
        estCost: "~$0.88",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~6 min",
        estCost: "~$0.48",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "trl-lib/kto-mix-14k",
        label: "KTO Mix 14k (unpaired)",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/trl-lib/kto-mix-14k",
        sourceLabel: "Hugging Face",
        examples: "13,500 binary-labeled examples",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Trajectories & feedback",
        href: "/docs/training/trajectories/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch
from grad import Grad, adapters, losses, optim

class KTOLoss(losses.CustomLoss):
    def __init__(self, ref_lps, desirable: list[bool], beta: float = 0.1, lam_d: float = 1.0, lam_u: float = 1.33):
        self.ref_lps, self.desirable, self.beta, self.lam_d, self.lam_u = ref_lps, desirable, beta, lam_d, lam_u

    def compute(self, data, out):
        kls = [
            ((out.logprobs[i] - torch.tensor(self.ref_lps[i], dtype=torch.float32)) * out.mask(i)).sum()
            for i in range(len(out))
        ]
        z0 = torch.stack(kls).detach().mean().clamp(min=0.0)
        terms = [
            self.lam_d * (1.0 - torch.sigmoid(self.beta * (kl - z0)))
            if good
            else self.lam_u * (1.0 - torch.sigmoid(self.beta * (z0 - kl)))
            for kl, good in zip(kls, self.desirable)
        ]
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf(
    "trl-lib/kto-mix-14k",
    split="train",
    prompt="prompt",
    completion="completion",
    metadata_columns={"label": "label"},
    limit=2048,
)
rows = list(ds.records())

total_steps = len(rows) // 32
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="kto-aligned",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=6.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = rows[(step - 1) * 32 : step * 32]
        chats = [{"messages": r["messages"], "train_on": "last"} for r in chunk]
        datums = trainer.render(chats).result().data
        ref_lps = trainer.forward(datums, weights="initial").result().logprobs
        desirable = [bool(r.get("metadata", {}).get("label")) for r in chunk]
        fb = trainer.forward_backward(datums, loss=KTOLoss(ref_lps, desirable, beta=0.1))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="dpo"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"kto_loss": fb_res.loss})
    artifact = trainer.export(name="kto-aligned").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch kto-aligned`,
    dryRunOutput: `Trainer   kto-aligned · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   trl-lib/kto-mix-14k (2,048 unpaired binary examples)
Loss      KTOLoss(beta=0.1, lam_d=1.0, lam_u=1.33) · weights='initial' ref
Budget    max_cost_usd=$6.00 · total_steps=64 · est. ~11 min (~$0.88)`,
    benchmarks: [
      {
        benchmark: "Unpaired alignment vs. DPO",
        paperReported:
          "Matches or exceeds DPO at 1B–30B scale using only binary thumbs-up/down labels",
        templateSetup: "kto-mix-14k · qwen/qwen3-8b · beta=0.1",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Archangel 7B Alignment Win Rate",
        context: "Mistral-7B GPT-4 judge win rate vs. SFT (KTO vs. DPO)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "DPO (paired)",
        baselineValue: 63.5,
        methodLabel: "KTO (unpaired binary)",
        methodValue: 65.8,
        deltaLabel: "+2.3 pts",
      },
    ],
    bibtex: `@inproceedings{ethayarajh2024kto,
  title={KTO: Model Alignment as Prospect Theoretic Optimization},
  author={Ethayarajh, Kawin and others},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "ipo",
    shortTitle: "IPO",
    title: "IPO: Identity Preference Optimization",
    authors: "Azar et al. (Google DeepMind)",
    year: 2023,
    arxivId: "2310.12036",
    arxivUrl: "https://arxiv.org/abs/2310.12036",
    category: "Preference Alignment",
    oneLiner:
      "Replace DPO's unbounded logsigmoid with a squared hinge target 1/(2*tau) so deterministic preferences never cause the policy to overfit and collapse KL.",
    story:
      "DeepMind showed a subtle pathology in DPO: whenever preference data is near-deterministic (annotators always pick A over B), DPO drives the log-probability gap toward infinity, completely ignoring KL regularization and overfitting the dataset. IPO replaces the Bradley-Terry logsigmoid with a bounded quadratic objective.",
    insight:
      "Regress the pairwise log-ratio margin directly to a finite target $\\frac{1}{2\\tau}$: $$\\mathcal{L}_{\\text{IPO}}(\\theta) = \\left(\\log \\frac{\\pi_\\theta(y_w \\mid x)}{\\pi_{\\text{ref}}(y_w \\mid x)} - \\log \\frac{\\pi_\\theta(y_l \\mid x)}{\\pi_{\\text{ref}}(y_l \\mid x)} - \\frac{1}{2\\tau}\\right)^2$$ Once the log-ratio margin reaches $\\frac{1}{2\\tau}$, the gradient drops cleanly to zero instead of pushing probabilities to extreme values.",
    whyGrad:
      "`trainer.forward(datums, weights='initial')` gives exact reference logprobs with zero extra GPU, and swapping DPO's logsigmoid for the bounded IPO quadratic target is a 10-line `losses.CustomLoss`.",
    whenToUse:
      "Use IPO instead of DPO when your preference dataset is small (500 to 3,000 pairs), high-agreement, or near-deterministic, where vanilla DPO tends to drive margins to infinity and degrade formatting after epoch 1. On large, noisy datasets like UltraFeedback, standard DPO is usually fine.",
    relatedPapers: [
      {
        slug: "dpo",
        note: "Minimizes logistic loss over log-ratio margins, which pushes margins unboundedly on deterministic preference pairs.",
      },
      {
        slug: "simpo",
        note: "Removes the reference model and adds an explicit margin $\\gamma$ to length-normalized log-probabilities.",
      },
      {
        slug: "kto",
        note: "Optimizes unpaired binary feedback with prospect-theoretic weighting instead of pairwise margins.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "10-line `CustomLoss` + `weights='initial'` reference pass reproduces exact IPO on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Render preference pairs and cache initial reference logprobs",
        explanation:
          "Interleave chosen and rejected chats at $(2k, 2k+1)$ and call `trainer.forward(datums, weights='initial')` on the same trainer. Caching initial reference log-probabilities on the same trainer avoids holding a duplicate reference checkpoint.",
        gradCall:
          "ref_lps = trainer.forward(datums, weights='initial').result().logprobs",
      },
      {
        title: "Regress the log-ratio margin toward $1 / (2\\tau)$",
        explanation:
          "Compute $r_w - r_l$ against `ref_lps` and minimize $((r_w - r_l) - \\frac{1}{2\\tau})^2$ inside `losses.CustomLoss`. Regressing the margin toward a finite target $1/(2\\tau)$ creates a natural stop-point that prevents KL blowup.",
        gradCall:
          "trainer.forward_backward(datums, loss=IPOLoss(ref_lps, tau=0.1))",
      },
      {
        title: "Step safely across multiple epochs and export",
        explanation:
          "IPO stays bounded even on small, high-agreement preference datasets without KL collapse. Bounded gradients allow multi-epoch training on compact domain preference sets without formatting collapse.",
        gradCall: "trainer.export(name='ipo-aligned').result().artifact",
      },
    ],
    gotchas: [
      "IPO is especially strong on small, high-agreement domain preference sets (500–3,000 pairs) where DPO overfits after 1 epoch.",
      "Typical $\\tau$ values sit around $0.1\\text{–}0.25$ (giving a target log-ratio margin of $2.0\\text{–}5.0$).",
      "Watch the empirical log-ratio margin `r_w - r_l` against your target $1 / (2\\tau)$: once the average margin approaches the target across the batch, stop training rather than forcing tighter variance.",
    ],
    linesOfCode: 41,
    typicalBaselineLoc: "~450 LOC TRL DPOTrainer config",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~11 min",
        estCost: "~$0.88",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~6 min",
        estCost: "~$0.48",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Binarized",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/HuggingFaceH4/ultrafeedback_binarized",
        sourceLabel: "Hugging Face",
        examples: "61,135 preference pairs",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      { label: "DPO guide", href: "/docs/training/recipes/dpo/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch
from grad import Grad, adapters, losses, optim

class IPOLoss(losses.CustomLoss):
    def __init__(self, ref_lps, tau: float = 0.1):
        self.ref_lps, self.tau = ref_lps, tau

    def compute(self, data, out):
        terms = []
        for k in range(0, len(out), 2):
            rw = ((out.logprobs[k] - torch.tensor(self.ref_lps[k], dtype=torch.float32)) * out.mask(k)).sum()
            rl = ((out.logprobs[k + 1] - torch.tensor(self.ref_lps[k + 1], dtype=torch.float32)) * out.mask(k + 1)).sum()
            terms.append(((rw - rl) - 0.5 / self.tau) ** 2)
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("HuggingFaceH4/ultrafeedback_binarized", split="train_prefs", limit=2000)
pairs = list(ds.records())

total_steps = len(pairs) // 32
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="ipo-aligned",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=6.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = pairs[(step - 1) * 32 : step * 32]
        chats = [
            {"messages": m, "train_on": "last"}
            for r in chunk
            for m in (r["chosen"], r["rejected"])
        ]
        datums = trainer.render(chats).result().data
        ref_lps = trainer.forward(datums, weights="initial").result().logprobs
        fb = trainer.forward_backward(datums, loss=IPOLoss(ref_lps, tau=0.1))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="dpo"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"ipo_loss": fb_res.loss})
    artifact = trainer.export(name="ipo-aligned").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch ipo-aligned`,
    dryRunOutput: `Trainer   ipo-aligned · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   HuggingFaceH4/ultrafeedback_binarized (2,000 pairs)
Loss      IPOLoss(tau=0.1, bounded target=5.0) · weights='initial' ref
Budget    max_cost_usd=$6.00 · total_steps=62 · est. ~11 min (~$0.88)`,
    benchmarks: [
      {
        benchmark: "Overfitting resistance",
        paperReported:
          "Eliminates DPO late-epoch degradation on deterministic preference sets",
        templateSetup: "UltraFeedback · qwen/qwen3-8b · tau=0.1",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Held-out Win Rate (Deterministic Pairs)",
        context: "Late-epoch stability at epoch 3 (IPO vs. DPO)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "DPO (epoch 3 overfit)",
        baselineValue: 54,
        methodLabel: "IPO (epoch 3)",
        methodValue: 68.5,
        deltaLabel: "+14.5 pts",
      },
    ],
    bibtex: `@inproceedings{azar2024ipo,
  title={A General Theoretical Paradigm to Understand Learning from Human Preferences},
  author={Azar, Mohammad Gheshlaghi and others},
  booktitle={AISTATS},
  year={2024}
}`,
  },
  {
    slug: "online-dpo",
    shortTitle: "Online DPO",
    title: "Online DPO: Direct Alignment from On-Policy AI Feedback",
    authors: "Guo et al. (Google DeepMind)",
    year: 2024,
    arxivId: "2402.04792",
    arxivUrl: "https://arxiv.org/abs/2402.04792",
    category: "Preference Alignment",
    oneLiner:
      "Close the distribution gap between offline DPO and RLHF by sampling fresh pairs from the live policy every step and ranking them online.",
    story:
      "Offline DPO trains on static completions generated by an older model, so the policy wastes capacity penalizing mistakes it no longer makes while never seeing its own new failure modes. Online DPO bridges DPO and RLHF: sample 2 fresh responses from the current policy, score them online with a deterministic verifier or reward model, and run DPO on the live winner/loser pair.",
    insight:
      "Alternate `trainer.snapshot().sample(prompts, num_samples=2)`, grade both live completions (skipping ties), score reference logprobs with `trainer.forward(..., weights='initial')`, and take an exact DPO gradient step via `losses.CustomLoss`.",
    whyGrad:
      "`trainer.snapshot().sample(num_samples=2)` generates live on-policy pairs with exact token IDs, `validators.IFEval()` grades instruction-following constraints locally with zero external APIs, and `trainer.forward(..., weights='initial')` scores the frozen reference on the same GPU.",
    whenToUse:
      "Use Online DPO when you have an automated judge, rubric, or verifier (like IFEval or a reward model) and want on-policy exploration without writing a full PPO/GRPO loop. If you lack an automated scorer and only have static logged pairs, stick to offline DPO.",
    relatedPapers: [
      {
        slug: "dpo",
        note: "Trains purely on static offline preference pairs, which can drift off-distribution as the policy updates.",
      },
      {
        slug: "grpo",
        note: "Samples $G \\ge 8$ rollouts per prompt with clipped policy gradients instead of pairwise $K=2$ preference updates.",
      },
      {
        slug: "spin",
        note: "Generates on-policy negatives against gold human demonstrations via self-play rather than using an external judge.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Snapshot sampling + zero-dep `validators.IFEval()` + `weights='initial'` reference scoring run full Online DPO on a single GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Sample two live candidates per prompt from the current snapshot",
        explanation:
          "Use trainer.snapshot() so on-policy pairs come straight from the latest policy weights with exact prompt_tokens. Sampling both candidates from the live trainer snapshot ensures gradients always correct current policy mistakes.",
        gradCall:
          "snap.sample(prompts, num_samples=2, max_tokens=512, temperature=0.8).result()",
      },
      {
        title: "Rank winner vs. loser and drop ties",
        explanation:
          "Score each pair with validators.IFEval() (or a trained reward model) and build exact Datum.from_sample() pairs only when scores differ. Dropping tied pairs keeps zero-information noise out of the pairwise logistic gradient.",
        gradCall:
          "Datum.from_sample(prompt_res, winner), Datum.from_sample(prompt_res, loser)",
      },
      {
        title: "Score initial reference logprobs and apply DPO loss",
        explanation:
          "Call `trainer.forward(datums, weights='initial')` and step with `OnlineDPOLoss(losses.CustomLoss)` on the same GPU. Reusing `weights='initial'` for reference log-probabilities keeps the entire online loop on one GPU.",
        gradCall:
          "trainer.forward_backward(datums, loss=OnlineDPOLoss(ref_lps, beta=0.1))",
      },
    ],
    gotchas: [
      "Always skip tied pairs ($|s_a - s_b| < 0.05$) so noisy rankings don't inject zero-margin noise.",
      "Online DPO converges in far fewer steps than offline DPO — evaluate periodically with `grad evals create` to catch over-optimization early.",
      "Track the fraction of dropped ties per step: if more than 60% of prompt pairs tie under your verifier, raise sampling temperature slightly (e.g. from `0.7` to `1.0`) or switch to harder prompts.",
    ],
    linesOfCode: 51,
    typicalBaselineLoc: "~1,100 LOC OnlineDPOTrainer + vLLM sampler",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~22 min",
        estCost: "~$1.75",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~11 min",
        estCost: "~$0.90",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "google/IFEval",
        label: "IFEval (built-in grad benchmark)",
        source: "grad built-in benchmark",
        sourceUrl: "https://huggingface.co/datasets/google/IFEval",
        sourceLabel: "Hugging Face",
        examples: "541 verifiable instruction prompts",
      },
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Prompts",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/HuggingFaceH4/ultrafeedback_binarized",
        sourceLabel: "Hugging Face",
        examples: "Prompts only (on-policy pairs)",
      },
    ],
    primitives: [
      {
        label: "Custom loops & snapshots",
        href: "/docs/training/custom-loops/",
      },
      { label: "Rubrics & validators.IFEval", href: "/docs/training/rubrics/" },
      { label: "DPO guide", href: "/docs/training/recipes/dpo/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
from grad import Datum, Grad, adapters, losses, optim, validators

class OnlineDPOLoss(losses.CustomLoss):
    def __init__(self, ref_lps, beta: float = 0.1):
        self.ref_lps, self.beta = ref_lps, beta

    def compute(self, data, out):
        terms = []
        for k in range(0, len(out), 2):
            dw = ((out.logprobs[k] - torch.tensor(self.ref_lps[k], dtype=torch.float32)) * out.mask(k)).sum()
            dl = ((out.logprobs[k + 1] - torch.tensor(self.ref_lps[k + 1], dtype=torch.float32)) * out.mask(k + 1)).sum()
            terms.append(-F.logsigmoid(self.beta * (dw - dl)))
        return torch.stack(terms).mean()

client = Grad()
ifeval = validators.IFEval()
ds = client.datasets.from_benchmark("ifeval", limit=512)
rows = list(ds.records())

total_steps = 40
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="online-dpo-ifeval",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=10.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = rows[((step - 1) * 16) % len(rows) : ((step - 1) * 16) % len(rows) + 16]
        prompts = [r["messages"][:1] for r in chunk]
        with trainer.snapshot() as snap:
            res = snap.sample(prompts, num_samples=2, max_tokens=512, temperature=0.8).result().results

        datums = []
        for p, r in zip(res, chunk):
            a, b = p.samples[0], p.samples[1]
            sa, sb = ifeval(a.text, r["expected_output"]), ifeval(b.text, r["expected_output"])
            if abs(sa - sb) < 0.05:
                continue
            win, lose = (a, b) if sa > sb else (b, a)
            datums.extend([Datum.from_sample(p, win), Datum.from_sample(p, lose)])
        if not datums:
            continue

        ref_lps = trainer.forward(datums, weights="initial").result().logprobs
        fb = trainer.forward_backward(datums, loss=OnlineDPOLoss(ref_lps, beta=0.1))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="dpo"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"online_dpo_loss": fb_res.loss, "pairs": float(len(datums) // 2)})
    artifact = trainer.export(name="online-dpo-ifeval").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch online-dpo-ifeval`,
    dryRunOutput: `Trainer   online-dpo-ifeval · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   ifeval (512 verifiable instruction prompts) · num_samples=2 online pairs
Loss      OnlineDPOLoss(beta=0.1) · validators.IFEval() · weights='initial' ref
Budget    max_cost_usd=$10.00 · total_steps=40 · est. ~22 min (~$1.75)`,
    benchmarks: [
      {
        benchmark: "Human/LLM win rate",
        paperReported:
          "Consistently beats offline DPO and matches online RLHF without a critic",
        templateSetup:
          "IFEval / UltraFeedback prompts · qwen/qwen3-8b · num_samples=2 online",
      },
    ],
    benchmarkCharts: [
      {
        metric: "AlpacaEval 2.0 Win Rate",
        context: "Gemma-2B-IT alignment (Online DPO vs. Offline DPO)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Offline DPO",
        baselineValue: 18.4,
        methodLabel: "Online DPO",
        methodValue: 26.7,
        deltaLabel: "+8.3 pts",
      },
    ],
    bibtex: `@article{guo2024online_dpo,
  title={Direct Language Model Alignment from Online AI Feedback},
  author={Guo, Shangmin and others},
  journal={arXiv preprint arXiv:2402.04792},
  year={2024}
}`,
  },
  {
    slug: "spin",
    shortTitle: "SPIN",
    title: "SPIN: Self-Play Fine-Tuning Converts Weak Models to Strong LLMs",
    authors: "Chen et al. (UCLA)",
    year: 2024,
    arxivId: "2401.01335",
    arxivUrl: "https://arxiv.org/abs/2401.01335",
    category: "Preference Alignment",
    oneLiner:
      "Keep improving past SFT using only your original gold dataset — pit the model against its own previous-iteration generations as synthetic negatives.",
    story:
      "Once SFT converges on a fixed human dataset, you normally have to collect brand-new preference annotations to push quality higher. SPIN turns the SFT dataset itself into an adversarial self-play game: the model generates synthetic answers, and the next iteration learns to distinguish real human answers from its own previous generations.",
    insight:
      "At round $t$, freeze $\\pi_{\\theta_{t-1}}$ as the opponent/reference, sample $\\hat{y} \\sim \\pi_{\\theta_{t-1}}(\\cdot \\mid x)$ as rejected against gold human $y$ as chosen, and minimize the SPIN logistic loss: $$\\mathcal{L}_{\\text{SPIN}}(\\theta_t) = -\\log \\sigma\\!\\left(\\beta \\left(\\log \\frac{\\pi_{\\theta_t}(y \\mid x)}{\\pi_{\\theta_{t-1}}(y \\mid x)} - \\log \\frac{\\pi_{\\theta_t}(\\hat{y} \\mid x)}{\\pi_{\\theta_{t-1}}(\\hat{y} \\mid x)}\\right)\\right)$$",
    whyGrad:
      "`trainer.forward(datums, weights=opponent)` accepts a live `Snapshot` directly — so one pinned `with trainer.snapshot() as opponent:` serves as both the round-$t$ synthetic generator and the exact round-$t$ reference model on a single GPU.",
    whenToUse:
      "Use SPIN when you have a clean set of gold SFT demonstrations (1k to 10k examples) and no preference annotations or reward model, and standard SFT has stopped improving. If you already have preference pairs or a verifiable grader, DPO or GRPO will be faster and stronger.",
    relatedPapers: [
      {
        slug: "dpo",
        note: "Uses human-labeled rejected responses instead of self-generated responses from the previous iteration.",
      },
      {
        slug: "online-dpo",
        note: "Ranks two live policy samples with an automated judge rather than contrasting policy samples against static SFT gold answers.",
      },
      {
        slug: "sdft",
        note: "Also learns from demonstrations without a reward model, but distills on-policy using the model itself conditioned on the demo.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "Passing `Snapshot` directly to `trainer.forward(..., weights=opponent)` implements exact multi-round SPIN on 1× GPU with zero extra deployments.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Pin the current weights as the round-t opponent snapshot",
        explanation:
          "Capture `with trainer.snapshot() as opponent:` at the start of each outer round so it stays fixed as both sampler and reference. Pinning the round-$t$ opponent snapshot keeps both the negative generator and reference distribution frozen within each round.",
        gradCall: "with trainer.snapshot() as opponent:",
      },
      {
        title:
          "Generate synthetic negatives and score both sides under opponent",
        explanation:
          "Sample one response per prompt from opponent, pair it with the gold human response, and pass weights=opponent to trainer.forward(). Scoring both gold and synthetic responses under the opponent snapshot computes the exact SPIN logistic margin.",
        gradCall:
          "ref_lps = trainer.forward(datums, weights=opponent).result().logprobs",
      },
      {
        title: "Step the SPIN logistic objective for 3 self-play rounds",
        explanation:
          "Push gold human responses up and previous-round synthetic generations down, then release the old opponent snapshot automatically. Limiting self-play to 2 to 3 rounds captures the bulk of the gain before synthetic negatives match human quality.",
        gradCall:
          "trainer.forward_backward(datums, loss=SPINLoss(ref_lps, beta=0.1))",
      },
    ],
    gotchas: [
      "Stop after 2–3 self-play rounds — once the policy closely matches the human distribution, extra rounds overfit stylistic quirks.",
      "Warm-start from an SFT artifact (`model='my-sft@latest'`) rather than a raw base model so round-0 generations aren't trivial to separate.",
      "Audit generated negatives at the end of every self-play round: once synthetic responses become nearly indistinguishable from gold answers, stop immediately or the model will start penalizing valid phrasing.",
    ],
    linesOfCode: 45,
    typicalBaselineLoc: "~800 LOC multi-round SPIN pipeline",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~19 min",
        estCost: "~$1.50",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~10 min",
        estCost: "~$0.80",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "HuggingFaceH4/ultrachat_200k",
        label: "UltraChat 200k (subset)",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/HuggingFaceH4/ultrachat_200k",
        sourceLabel: "Hugging Face",
        examples: "2,048 gold SFT conversations",
      },
    ],
    primitives: [
      {
        label: "Snapshots & Trainer.forward",
        href: "/docs/training/custom-loops/",
      },
      { label: "DPO guide", href: "/docs/training/recipes/dpo/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
from grad import Datum, Grad, adapters, losses, optim

class SPINLoss(losses.CustomLoss):
    def __init__(self, ref_lps, beta: float = 0.1):
        self.ref_lps, self.beta = ref_lps, beta

    def compute(self, data, out):
        terms = []
        for k in range(0, len(out), 2):
            dw = ((out.logprobs[k] - torch.tensor(self.ref_lps[k], dtype=torch.float32)) * out.mask(k)).sum()
            dl = ((out.logprobs[k + 1] - torch.tensor(self.ref_lps[k + 1], dtype=torch.float32)) * out.mask(k + 1)).sum()
            terms.append(-F.logsigmoid(self.beta * (dw - dl)))
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("HuggingFaceH4/ultrachat_200k", split="train_sft", limit=1024)
rows = list(ds.records())

rounds, steps_per_round = 3, len(rows) // 32
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="spin-selfplay",
    adapter=adapters.LoRA(rank=32),
    total_steps=rounds * steps_per_round,
    max_cost_usd=10.0,
) as trainer:
    for rnd in range(rounds):
        with trainer.snapshot() as opponent:
            for i in range(steps_per_round):
                chunk = rows[i * 32 : (i + 1) * 32]
                prompts = [r["messages"][:-1] for r in chunk]
                gold_datums = trainer.render([{"messages": r["messages"], "train_on": "last"} for r in chunk]).result().data
                synth_res = opponent.sample(prompts, num_samples=1, max_tokens=512, temperature=0.8).result().results

                pair_datums = []
                for gold_d, syn_p in zip(gold_datums, synth_res):
                    pair_datums.extend([gold_d, Datum.from_sample(syn_p, syn_p.samples[0])])

                ref_lps = trainer.forward(pair_datums, weights=opponent).result().logprobs
                fb = trainer.forward_backward(pair_datums, loss=SPINLoss(ref_lps, beta=0.1))
                opt = trainer.optim_step(optim.AdamW(lr="auto", objective="dpo"))
                fb_res, opt_res = fb.result(), opt.result()
                trainer.log_metrics(opt_res.step, {"round": float(rnd), "spin_loss": fb_res.loss})
    artifact = trainer.export(name="spin-selfplay").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch spin-selfplay`,
    dryRunOutput: `Trainer   spin-selfplay · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   HuggingFaceH4/ultrachat_200k (1,024 gold SFT chats · 3 self-play rounds)
Loss      SPINLoss(beta=0.1) · weights=opponent (live Snapshot reference)
Budget    max_cost_usd=$10.00 · total_steps=96 · est. ~19 min (~$1.50)`,
    benchmarks: [
      {
        benchmark: "Open LLM Leaderboard",
        paperReported:
          "+6 pts average gain over SFT without any extra preference data",
        templateSetup: "UltraChat subset · 3 self-play rounds · qwen/qwen3-8b",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Open LLM Leaderboard Average",
        context: "Zephyr-7B-SFT-Full after 3 SPIN rounds vs. SFT base",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Zephyr-7B SFT baseline",
        baselineValue: 58.1,
        methodLabel: "SPIN (Iteration 3)",
        methodValue: 63.1,
        deltaLabel: "+5.0 pts",
      },
    ],
    bibtex: `@inproceedings{chen2024spin,
  title={Self-Play Fine-Tuning Converts Weak Language Models to Strong Language Models},
  author={Chen, Zixiang and others},
  booktitle={ICML},
  year={2024}
}`,
  },
];

import type { PaperGuide } from "./types";

export const distillationCompressionPapers: PaperGuide[] = [
  {
    slug: "sdft",
    shortTitle: "SDFT",
    title: "Self-Distillation Fine-Tuning (SDFT)",
    authors: "Shenfeld et al.",
    year: 2026,
    arxivId: "2601.19897",
    arxivUrl: "https://arxiv.org/abs/2601.19897",
    category: "Distillation & Compression",
    oneLiner:
      "Learn new skills from demonstrations without catastrophic forgetting by using the same model's frozen initial weights conditioned on an in-context golden demo as teacher.",
    story:
      "Fine-tuning a model on a new domain with offline SFT almost always degrades its existing general skills because cross-entropy forces the model onto somebody else's exact wording. SDFT solves continual learning with a disarmingly simple twist: let the base model teach itself on-policy using the golden answer as an in-context hint.",
    insight:
      "Sample completions on-policy from the student seeing only the bare question. Then score those exact student completion tokens under the model's frozen initial weights seeing (question + golden demonstration), and apply per-token reverse-KL distillation advantages.",
    whyGrad:
      "grad.SelfDistiller wraps TrainerTeacher(trainer, weights='initial') so the teacher shares the student's GPU with zero extra VRAM, handles per-prompt hint_fn rendering and prefix caching, and updates the student with calibrated optim.AdamW(lr='auto', objective='distill').",
    smoothness: {
      rating: "Effortless",
      verdict:
        "SelfDistiller + teacher_weights='initial' turns SDFT into a 26-line single-GPU loop with zero separate teacher deployment.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Open one single-GPU LoRA trainer",
        explanation:
          "Start a trainer on qwen/qwen3-8b (36 GB VRAM); its frozen initial weights serve as the self-teacher with zero extra GPU memory.",
        gradCall:
          'client.trainers.create("qwen/qwen3-8b", name="sdft-continual", max_cost_usd=5.0, adapter=adapters.LoRA(rank=64))',
      },
      {
        title: "Configure SelfDistiller with hint_fn",
        explanation:
          "Pass hint_fn(prompt) returning the golden demonstration for the teacher's system/user context while the student rolls out on the bare prompt.",
        gradCall:
          'SelfDistiller(trainer, hint_fn=lambda p: hints[str(p)], teacher_weights="initial", mode="reverse_kl")',
      },
      {
        title: "Run on-policy distillation steps and log live metrics",
        explanation:
          "Each distiller.step() rolls out the student, scores completions under the hinted initial weights, and pipelines forward_backward + optim_step with objective='distill'.",
        gradCall:
          'distiller.step(prompts, sample={"max_tokens": 512, "temperature": 1.0}, optim=optim.AdamW(lr="auto", objective="distill"))',
      },
      {
        title: "Checkpoint and promote to an immutable artifact",
        explanation:
          "Save a bound Checkpoint, attach continual-learning metadata, and promote it directly to a downloadable peft_lora artifact.",
        gradCall:
          'ckpt = trainer.save_state("sdft-final").result().checkpoint; ckpt.promote(name="sdft-sciknoweval")',
      },
    ],
    gotchas: [
      "Keep teacher_weights='initial' (or pin a periodic trainer.snapshot()) — using weights='current' turns the teacher into a moving target every step.",
      "Always sample with top_p=1.0 and temperature in (0, 2] so student sampling log-probs remain exact and untruncated.",
    ],
    linesOfCode: 26,
    typicalBaselineLoc: "~1,100 LOC distributed self-distillation stack",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~18 min",
        estCost: "~$1.60",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~9 min",
        estCost: "~$0.85",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (higher capacity · 56 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~28 min",
        estCost: "~$3.20",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://hicai-zju/SciKnowEval",
        label: "SciKnowEval Chemistry",
        source: "Hugging Face (public)",
        examples: "1,200 science demos + held-out eval",
      },
      {
        id: "hf://HuggingFaceH4/no_robots",
        label: "No Robots Demonstrations",
        source: "Hugging Face (public)",
        examples: "9,500 human-written demonstrations",
      },
    ],
    primitives: [
      {
        label: "Distillation guide",
        href: "/docs/training/recipes/distillation/",
      },
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      { label: "Checkpoints & Artifacts", href: "/docs/training/artifacts/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from datasets import load_dataset
from grad import Grad, SelfDistiller, adapters, losses, optim

client = Grad()
rows = list(load_dataset("HuggingFaceH4/no_robots", split="train[:512]"))
prompts = [r["messages"][0]["content"] for r in rows]
hints = {
    r["messages"][0]["content"]: f"Reference solution:\\n{r['messages'][-1]['content']}"
    for r in rows
}

with client.trainers.create(
    "qwen/qwen3-8b",
    name="sdft-continual",
    max_cost_usd=5.0,
    adapter=adapters.LoRA(rank=64, merge_on_export=True),
) as trainer:
    distiller = SelfDistiller(
        trainer,
        hint_fn=lambda p: hints.get(str(p), ""),
        teacher_weights="initial",  # zero extra GPU memory
        mode="reverse_kl",
        loss=losses.ImportanceSampling(),
    )
    for start in range(0, len(prompts), 16):
        res = distiller.step(
            prompts[start : start + 16],
            sample={"max_tokens": 512, "temperature": 1.0},
            optim=optim.AdamW(lr="auto", objective="distill"),
        )
        trainer.log_metrics(
            res.optim_step.step,
            {"kl_reverse": res.metrics["distill_kl_reverse"], "loss": res.metrics["loss"]},
        )

    ckpt = trainer.save_state("sdft-final", metadata={"method": "sdft"}).result().checkpoint
    artifact = ckpt.promote(name="sdft-continual-8b")
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1 (opens browser or use --device on SSH)
grad login

# 2. Run the SelfDistiller loop
python train.py

# 3. Watch live KL, loss, and sample queue in another terminal
grad trainers watch sdft-continual

# 4. Download the promoted artifact
grad artifacts download sdft-continual-8b@latest --output ./sdft-continual-8b`,
    dryRunOutput: `Trainer   trn_7c2e4a91b03d5f6e8a1c2b3d · sdft-continual (running)
Model     qwen/qwen3-8b · LoRA(rank=64, alpha=32) · teacher_weights=initial
Step 001  kl_reverse=0.4182  loss=-0.1042  distill_tokens=4,812  step_s=8.4
Step 016  kl_reverse=0.1429  loss=-0.0318  distill_tokens=4,960  step_s=8.1
Step 032  kl_reverse=0.0684  loss=-0.0112  distill_tokens=5,024  step_s=8.2
Promoted  sdft-continual-8b@2026-12-01-1 (merged_safetensors · 1× H100 · ~$1.60)`,
    benchmarks: [
      {
        benchmark: "Continual skill acquisition",
        paperReported:
          "Matches or exceeds SFT on target skills while preserving prior benchmark accuracy",
        templateSetup:
          "qwen/qwen3-8b · SelfDistiller(teacher_weights='initial', mode='reverse_kl')",
      },
    ],
    bibtex: `@article{shenfeld2026sdft,
  title={Self-Distillation Enables Continual Learning},
  author={Shenfeld, Idan and others},
  journal={arXiv preprint arXiv:2601.19897},
  year={2026}
}`,
  },
  {
    slug: "cartridges",
    shortTitle: "Cartridges",
    title: "Context Cartridges: Long-Context KV Compression via Self-Study",
    authors: "Eyuboglu et al. (Stanford / Hazy Research)",
    year: 2025,
    arxivId: "2506.06266",
    arxivUrl: "https://arxiv.org/abs/2506.06266",
    category: "Distillation & Compression",
    oneLiner:
      "Compress a static multi-thousand-token corpus into 256 trainable prefix tokens on a frozen base model and hot-swap cartridges per document set.",
    story:
      "Prepending a 25k-token API manual or legal dossier to every request burns massive KV-cache RAM and prefill compute on every single call. Cartridges showed you can train a tiny 256-token prefix offline via self-study distillation — shrinking KV memory up to 38× while leaving the base model 100% frozen.",
    insight:
      "Freeze all LLM weights and optimize only the prepended prefix tokens (adapters.PrefixKV) using top-k KL distillation against the same model reading the full corpus in context.",
    whyGrad:
      "CartridgeRecipe is a first-class managed recipe in grad: pass Context.from_file(...) plus unlabeled user prompts, inspect the $0 plan via client.runs.plan(...), and export a verified cartridge artifact with kl_reduction eval metrics.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed CartridgeRecipe with calibrated lr='auto' (1e-2 on qwen/qwen3-8b), TopKKLDistill, and automatic kl_reduction evaluation.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "cartridge",
      model: "qwen/qwen3-8b",
      gpuLabel: "1× H100 (80 GB)",
      minGpuMemoryGb: 36,
      hfDataset: "tau/scrolls",
      hfConfig: "quality",
      hfSplit: "train",
      datasetName: "scrolls-quality-prompts",
      runName: "quality-cartridge",
      maxCostUsd: 5,
      estMinutes: 14,
      estUsd: 1.4,
      cliCommand:
        "grad datasets import hf tau/scrolls --config quality --split train --limit 1000 --name scrolls-quality-prompts && grad train --dataset scrolls-quality-prompts --name quality-cartridge --recipe cartridge --model qwen/qwen3-8b --context-file ./corpus.md --num-tokens 256 --max-cost-usd 5 --wait",
      recipeNote:
        "Trains a 256-token PrefixKV cartridge on frozen qwen/qwen3-8b weights with calibrated lr='auto' and losses.TopKKLDistill(top_k=20).",
    },
    walkthrough: [
      {
        title: "Import representative prompts (no labels needed)",
        explanation:
          "Import a public long-context QA dataset or push 500–2,000 real user prompts that query your static corpus.",
        gradCall:
          'client.datasets.from_hf("tau/scrolls", config="quality", split="train", limit=1000, name="scrolls-quality-prompts")',
      },
      {
        title: "Attach the static document via Context.from_file",
        explanation:
          "CartridgeRecipe feeds context + prompt to the frozen teacher and trains only the 256 virtual prefix tokens on the student.",
        gradCall:
          'CartridgeRecipe(model="qwen/qwen3-8b", context=Context.from_file("./corpus.md"), num_tokens=256)',
      },
      {
        title: "Estimate cost ($0) and run managed training",
        explanation:
          "Check token volume with client.runs.plan(...) — teacher prefill over the context is included in the estimate — then launch with a hard max_cost_usd cap.",
        gradCall:
          'client.runs.create(dataset=ds, name="quality-cartridge", recipe=recipe, max_cost_usd=5.0).wait()',
      },
      {
        title: "Download and serve cartridge.safetensors",
        explanation:
          "Check eval_report.kl_reduction, then download the cartridge bundle and load it with the standalone transformers slot loader.",
        gradCall: 'run.download("./quality-cartridge")',
      },
    ],
    gotchas: [
      "Prefix parameters require ~100× higher learning rate (~1e-2) than LoRA — leave lr='auto' so grad uses the catalog's calibrated cartridge LR.",
      "Context + prompt + max_new_tokens must fit inside the base model's 32,768-token window; bump num_tokens to 512–1024 for denser corpora.",
    ],
    linesOfCode: 16,
    typicalBaselineLoc: "~900 LOC custom attention & KV-cache hooks",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (default · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~14 min",
        estCost: "~$1.40",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~7 min",
        estCost: "~$0.70",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (larger capacity · 56 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~22 min",
        estCost: "~$2.40",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://tau/scrolls",
        label: "SCROLLS QuALITY Long-Context QA",
        source: "Hugging Face (public · config=quality)",
        examples: "Long documents + comprehension prompts",
      },
      {
        id: "hf://nyu-mll/quality",
        label: "QuALITY Corpus",
        source: "Hugging Face (public)",
        examples: "Long stories + QA probes",
      },
    ],
    primitives: [
      {
        label: "Context Cartridges recipe",
        href: "/docs/training/recipes/cartridges/",
      },
      { label: "Artifacts & formats", href: "/docs/training/artifacts/" },
      {
        label: "Training parameters",
        href: "/docs/reference/training-parameters/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Context, Grad, losses
from grad.recipes import CartridgeRecipe

client = Grad()
dataset = client.datasets.from_hf(
    "tau/scrolls", config="quality", split="train", limit=1000, name="scrolls-quality-prompts"
)

recipe = CartridgeRecipe(
    model="qwen/qwen3-8b",
    context=Context.from_file("./corpus.md"),
    num_tokens=256,
    loss=losses.TopKKLDistill(top_k=20),
)

print(client.runs.plan(dataset=dataset, name="quality-cartridge", recipe=recipe))
run = client.runs.create(
    dataset=dataset, name="quality-cartridge", recipe=recipe, max_cost_usd=5.0
).wait()

print(run.artifact.ref, run.eval_report)
run.download("./quality-cartridge")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import long-context prompts from Hugging Face
grad datasets import hf tau/scrolls --config quality --split train --limit 1000 --name scrolls-quality-prompts

# 3. Preview cost ($0) and run CartridgeRecipe
grad train --dataset scrolls-quality-prompts --name quality-cartridge \\
  --recipe cartridge --model qwen/qwen3-8b --context-file ./corpus.md --num-tokens 256 --plan
grad train --dataset scrolls-quality-prompts --name quality-cartridge \\
  --recipe cartridge --model qwen/qwen3-8b --context-file ./corpus.md --num-tokens 256 --max-cost-usd 5 --wait

# 4. Download the cartridge bundle
grad artifacts download quality-cartridge@latest --output ./quality-cartridge`,
    dryRunOutput: `Plan      quality-cartridge · recipe=cartridge · model=qwen/qwen3-8b
Dataset   scrolls-quality-prompts v1 (1,000 prompts · by_session 10% eval)
Params    num_tokens=256, top_k=20, lr=0.01 (auto), max_new_tokens=256
Memory    min_gpu_memory_gb=36 (1× H100 80 GB)
Estimate  ~14 min · ~$1.40 (includes teacher context prefill) · warnings: 0`,
    benchmarks: [
      {
        benchmark: "KV memory & throughput",
        paperReported:
          "38.6× smaller KV memory & up to 26.4× higher throughput vs. in-context prompting",
        templateSetup:
          "qwen/qwen3-8b · CartridgeRecipe(num_tokens=256, top_k=20)",
      },
    ],
    bibtex: `@article{eyuboglu2025cartridges,
  title={Cartridges: Lightweight and general-purpose long context representations via self-study},
  author={Eyuboglu, Sabri and others},
  journal={arXiv preprint arXiv:2506.06266},
  year={2025}
}`,
  },
  {
    slug: "gkd",
    shortTitle: "GKD",
    title: "On-Policy Distillation of Language Models (GKD)",
    authors: "Agarwal et al. (Google DeepMind)",
    year: 2024,
    arxivId: "2306.13649",
    arxivUrl: "https://arxiv.org/abs/2306.13649",
    category: "Distillation & Compression",
    oneLiner:
      "Fix exposure bias in model distillation by training the student on its own generated rollouts using generalized Jensen-Shannon divergence against a larger teacher.",
    story:
      "Classic distillation fine-tunes a small student on static completions generated by a big teacher — but at inference time, the student conditions on its own earlier tokens and immediately drifts off distribution. GKD fixes exposure bias by sampling rollouts from the student and minimizing Jensen-Shannon divergence (JSD) against the teacher.",
    insight:
      "Sample completions on-policy from the student, score those exact tokens under a larger same-tokenizer teacher, and optimize JSD advantages that smoothly balance mode-covering (forward KL) and mode-seeking (reverse KL) behavior.",
    whyGrad:
      "OnPolicyDistiller(..., mode='jsd') supports TrainerTeacher, SnapshotTeacher, and OpenAITeacher (for a remote 32B vLLM/SGLang teacher) in 26 lines, while DistillRecipe offers managed on-policy top-k KL when a 14B teacher fits on the same GPU.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "OnPolicyDistiller(mode='jsd') + OpenAITeacher runs exact on-policy JSD distillation from a 32B teacher into a 4B student on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Connect a same-tokenizer teacher via OpenAITeacher",
        explanation:
          "Point OpenAITeacher at any OpenAI-compatible vLLM or SGLang server hosting Qwen/Qwen3-32B (or use SnapshotTeacher on a decoupled qwen/qwen3-14b sampler).",
        gradCall:
          'OpenAITeacher("http://teacher-host:8000/v1", model="Qwen/Qwen3-32B")',
      },
      {
        title: "Create OnPolicyDistiller with mode='jsd'",
        explanation:
          "Select mode='jsd' so per-token advantages balance forward and reverse KL without exploding when student probabilities are small.",
        gradCall:
          'OnPolicyDistiller(trainer, teacher, mode="jsd", loss=losses.ImportanceSampling())',
      },
      {
        title: "Step on unlabeled prompt batches and monitor KL",
        explanation:
          "Use optim.AdamW(lr='auto', objective='distill') and push distill_kl_reverse / loss to grad trainers watch via trainer.log_metrics().",
        gradCall:
          'distiller.step(batch, sample={"max_tokens": 256, "temperature": 1.0}, optim=optim.AdamW(lr="auto", objective="distill"))',
      },
    ],
    gotchas: [
      "OpenAITeacher scores echo log-probs at temperature=1.0, so sample the student at temperature=1.0 and top_p=1.0 for exact alignment.",
      "Student and teacher MUST share the exact same tokenizer (e.g. qwen/qwen3-4b student with Qwen/Qwen3-14B or Qwen/Qwen3-32B teacher).",
    ],
    linesOfCode: 26,
    typicalBaselineLoc: "~950 LOC TRL GKDTrainer + custom teacher scorer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b student (20 GB) ← 32B teacher",
        compute: "1× H100 (80 GB)",
        duration: "~16 min",
        estCost: "~$1.35",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b student (36 GB) ← 32B teacher",
        compute: "1× H100 (80 GB)",
        duration: "~24 min",
        estCost: "~$2.10",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://HuggingFaceH4/no_robots",
        label: "No Robots Prompts",
        source: "Hugging Face (public)",
        examples: "9,500 diverse prompts",
      },
    ],
    primitives: [
      {
        label: "Distillation guide",
        href: "/docs/training/recipes/distillation/",
      },
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import os
from datasets import load_dataset
from grad import Grad, OnPolicyDistiller, OpenAITeacher, adapters, losses, optim

client = Grad()
prompts = [
    r["messages"][0]["content"]
    for r in load_dataset("HuggingFaceH4/no_robots", split="train[:1024]")
]

with (
    OpenAITeacher(
        os.environ["TEACHER_BASE_URL"],
        model="Qwen/Qwen3-32B",
        api_key=os.environ.get("TEACHER_API_KEY"),
    ) as teacher,
    client.trainers.create(
        "qwen/qwen3-4b",
        name="gkd-4b-jsd",
        max_cost_usd=5.0,
        adapter=adapters.LoRA(rank=32, merge_on_export=True),
    ) as trainer,
):
    distiller = OnPolicyDistiller(
        trainer, teacher, mode="jsd", loss=losses.ImportanceSampling()
    )
    for start in range(0, len(prompts), 32):
        res = distiller.step(
            prompts[start : start + 32],
            sample={"max_tokens": 256, "temperature": 1.0},
            optim=optim.AdamW(lr="auto", objective="distill"),
        )
        trainer.log_metrics(
            res.optim_step.step,
            {"kl_reverse": res.metrics["distill_kl_reverse"], "loss": res.metrics["loss"]},
        )

    artifact = trainer.export(name="gkd-4b-from-32b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Point at your same-tokenizer teacher endpoint (vLLM / SGLang) and run GKD
export TEACHER_BASE_URL="http://localhost:8000/v1"
python train.py

# 3. Monitor live JSD distillation metrics
grad trainers watch gkd-4b-jsd

# Or run managed single-GPU on-policy top-k KL from qwen/qwen3-14b with zero code:
grad datasets import hf HuggingFaceH4/no_robots --split train --limit 2000 --name no-robots-prompts
grad train --dataset no-robots-prompts --name gkd-managed-4b --recipe distill \\
  --model qwen/qwen3-4b --teacher qwen/qwen3-14b --rollout on-policy --wait`,
    dryRunOutput: `Trainer   trn_4b9a1f2c8d0e3a71b5c2d904 · gkd-4b-jsd (running)
Model     qwen/qwen3-4b · LoRA(rank=32) ← OpenAITeacher(Qwen/Qwen3-32B) · mode=jsd
Step 001  kl_reverse=0.6140  loss=-0.1294  distill_tokens=6,412  step_s=6.8
Step 016  kl_reverse=0.2512  loss=-0.0481  distill_tokens=6,590  step_s=6.5
Step 032  kl_reverse=0.1185  loss=-0.0219  distill_tokens=6,704  step_s=6.6
Exported  gkd-4b-from-32b@2026-12-01-1 (merged_safetensors · 1× H100 · ~$1.35)`,
    benchmarks: [
      {
        benchmark: "Summarization & instruction following",
        paperReported:
          "Outperforms sequence-level KD & forward KL across T5/Gemma students",
        templateSetup:
          "No Robots prompts · qwen/qwen3-4b ← Qwen3-32B · OnPolicyDistiller(mode='jsd')",
      },
    ],
    bibtex: `@inproceedings{agarwal2024gkd,
  title={On-Policy Distillation of Language Models: Learning from Self-Generated Mistakes},
  author={Agarwal, Rishabh and others},
  booktitle={ICLR},
  year={2024}
}`,
  },
  {
    slug: "minillm",
    shortTitle: "MiniLLM",
    title: "MiniLLM: Knowledge Distillation with Reverse KL",
    authors: "Gu et al. (Microsoft Research)",
    year: 2024,
    arxivId: "2306.08543",
    arxivUrl: "https://arxiv.org/abs/2306.08543",
    category: "Distillation & Compression",
    oneLiner:
      "Stop small students from smearing probability mass over hallucinated tails — minimize reverse KL on-policy so the student locks onto the teacher's sharpest modes.",
    story:
      "A 4B student simply does not have enough capacity to match every mode of a larger teacher's distribution. Standard forward KL punishes the student for missing any teacher mode, forcing it to spread thin probability everywhere and hallucinate. MiniLLM flips the direction to reverse KL with a variance-reducing baseline so the student focuses cleanly on high-probability teacher responses.",
    insight:
      "Sample y ~ pi_student(x), score exact token log-probs under the teacher, and apply per-token reverse-KL policy-gradient advantages A_t = (log p_teacher - log p_student) - b with batch-mean baseline centering.",
    whyGrad:
      "OnPolicyDistiller(..., mode='reverse_kl', center_baseline=True) paired with SnapshotTeacher on a decoupled SamplingClient implements MiniLLM's exact reverse-KL policy gradient in 25 lines — with no custom teacher server required.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "OnPolicyDistiller(mode='reverse_kl', center_baseline=True) + SnapshotTeacher gives exact MiniLLM variance-reduced reverse KL out of the box.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Open a decoupled sample-only teacher session",
        explanation:
          "Use client.trainers.open_sampler('qwen/qwen3-14b') to score student tokens via SnapshotTeacher without allocating optimizer or gradient buffers for the teacher.",
        gradCall:
          'sampler = client.trainers.open_sampler("qwen/qwen3-14b", max_cost_usd=3.0); teacher = SnapshotTeacher(sampler.snapshot())',
      },
      {
        title: "Configure reverse KL with variance-reducing baseline",
        explanation:
          "Set mode='reverse_kl' and center_baseline=True to subtract the weighted batch-mean KL advantage, stabilizing policy gradients just like MiniLLM's single-step control variate.",
        gradCall:
          'OnPolicyDistiller(student, teacher, mode="reverse_kl", center_baseline=True)',
      },
      {
        title: "Update student with calibrated distill LR",
        explanation:
          "Run distiller.step() with optim.AdamW(lr='auto', objective='distill') and export the mode-seeking 4B adapter.",
        gradCall:
          'distiller.step(prompts, sample={"max_tokens": 256, "temperature": 1.0}, optim=optim.AdamW(lr="auto", objective="distill"))',
      },
    ],
    gotchas: [
      "Reverse KL can narrow response diversity if run too long — enable center_baseline=True and stop once held-out reverse KL flattens.",
      "Always match tokenizers between student and teacher (e.g., qwen/qwen3-1.7b or qwen/qwen3-4b with qwen/qwen3-14b).",
    ],
    linesOfCode: 25,
    typicalBaselineLoc: "~1,300 LOC policy-gradient reverse-KL trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (20 GB) ← qwen/qwen3-14b",
        compute: "1× H100 (80 GB)",
        duration: "~14 min",
        estCost: "~$1.30",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-1.7b",
        label: "qwen/qwen3-1.7b (12 GB) ← qwen/qwen3-14b",
        compute: "1× H100 (80 GB)",
        duration: "~9 min",
        estCost: "~$0.85",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (36 GB) ← qwen/qwen3-14b",
        compute: "1× H100 (80 GB)",
        duration: "~20 min",
        estCost: "~$1.95",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://HuggingFaceH4/no_robots",
        label: "No Robots Prompts",
        source: "Hugging Face (public)",
        examples: "9,500 prompts",
      },
    ],
    primitives: [
      {
        label: "Distillation guide",
        href: "/docs/training/recipes/distillation/",
      },
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      { label: "Primitives reference", href: "/docs/reference/primitives/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from datasets import load_dataset
from grad import Grad, OnPolicyDistiller, SnapshotTeacher, adapters, losses, optim

client = Grad()
prompts = [
    r["messages"][0]["content"]
    for r in load_dataset("HuggingFaceH4/no_robots", split="train[:1024]")
]

with (
    client.trainers.open_sampler("qwen/qwen3-14b", name="minillm-teacher", max_cost_usd=3.0) as teacher_sampler,
    teacher_sampler.snapshot() as teacher_snap,
    client.trainers.create(
        "qwen/qwen3-4b",
        name="minillm-4b",
        max_cost_usd=4.0,
        adapter=adapters.LoRA(rank=32, merge_on_export=True),
    ) as student,
):
    distiller = OnPolicyDistiller(
        student,
        SnapshotTeacher(teacher_snap),
        mode="reverse_kl",
        center_baseline=True,
        loss=losses.ImportanceSampling(),
    )
    for start in range(0, len(prompts), 32):
        res = distiller.step(
            prompts[start : start + 32],
            sample={"max_tokens": 256, "temperature": 1.0},
            optim=optim.AdamW(lr="auto", objective="distill"),
        )
        student.log_metrics(
            res.optim_step.step,
            {"kl_reverse": res.metrics["distill_kl_reverse"], "baseline": res.metrics["distill_baseline"]},
        )
    artifact = student.export(name="minillm-4b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Launch the MiniLLM reverse-KL loop
python train.py

# 3. Watch live reverse-KL and baseline telemetry
grad trainers watch minillm-4b

# 4. Download the merged 4B artifact
grad artifacts download minillm-4b@latest --output ./minillm-4b`,
    dryRunOutput: `Trainer   trn_9a1d5e3b0f4c2871a6e39d12 · minillm-4b (running)
Model     qwen/qwen3-4b ← SnapshotTeacher(qwen/qwen3-14b) · mode=reverse_kl (centered)
Step 001  kl_reverse=0.5820  baseline=-0.5820  distill_tokens=6,280  step_s=5.9
Step 016  kl_reverse=0.2194  baseline=-0.2194  distill_tokens=6,410  step_s=5.7
Step 032  kl_reverse=0.0982  baseline=-0.0982  distill_tokens=6,502  step_s=5.8
Exported  minillm-4b@2026-12-01-1 (merged_safetensors · 1× H100 · ~$1.30)`,
    benchmarks: [
      {
        benchmark: "Hallucination & ROUGE-L",
        paperReported:
          "Consistently beats forward KD on GPT-2/OPT/LLaMA students with lower exposure bias",
        templateSetup:
          "No Robots · qwen/qwen3-4b ← qwen/qwen3-14b · reverse_kl + center_baseline=True",
      },
    ],
    bibtex: `@inproceedings{gu2024minillm,
  title={MiniLLM: Knowledge Distillation of Large Language Models},
  author={Gu, Yuxian and others},
  booktitle={ICLR},
  year={2024}
}`,
  },
  {
    slug: "distillm",
    shortTitle: "DistiLLM",
    title: "DistiLLM: Skew-KL Distillation with Adaptive Off-Policy Replay",
    authors: "Ko et al.",
    year: 2024,
    arxivId: "2402.03898",
    arxivUrl: "https://arxiv.org/abs/2402.03898",
    category: "Distillation & Compression",
    oneLiner:
      "Cut on-policy distillation wall-clock time 2×–4× by pairing a bounded skew/JSD divergence with a rolling off-policy trajectory replay buffer.",
    story:
      "Pure on-policy distillation (GKD / MiniLLM) is slow because generating fresh rollouts every single step dominates GPU wall-clock time, while unclipped forward KL explodes when student probabilities are tiny. DistiLLM pairs a bounded skew-mixture divergence with an adaptive replay buffer that reuses recent trajectories across steps.",
    insight:
      "Generate fresh student rollouts every other step, cache the resulting teacher-scored datums in a bounded deque, and update on replayed batches with clipped PPO importance sampling so slightly stale rollouts remain stable.",
    whyGrad:
      "OnPolicyDistiller.prepare_datums() computes bounded JSD or clipped forward-KL advantages cleanly into a reusable Batch of Datums, and losses.PPO(clip_low=0.2, clip_high=0.2) guards off-policy replay updates in 29 lines.",
    smoothness: {
      rating: "Clean",
      verdict:
        "OnPolicyDistiller(mode='jsd', loss=losses.PPO()) + a standard Python deque cuts rollout & teacher scoring calls in half.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Use bounded JSD / clipped forward-KL advantages",
        explanation:
          "Configure OnPolicyDistiller with mode='jsd' (or mode='forward_kl', clip_kl=10.0) and losses.PPO() so replayed off-policy batches stay bounded.",
        gradCall:
          'OnPolicyDistiller(student, teacher, mode="jsd", loss=losses.PPO(clip_low=0.2, clip_high=0.2))',
      },
      {
        title: "Cache teacher-scored batches in a bounded replay deque",
        explanation:
          "Roll out and score fresh trajectories on even steps; on odd steps, replay buffered Datums with zero sampling or teacher RPCs.",
        gradCall: "replay_buf.append(res.batch)",
      },
      {
        title: "Replay with PPO clipping and log throughput gains",
        explanation:
          "Feed buffered batches straight into student.forward_backward(replayed, loss=losses.PPO()) + optim_step(optim.AdamW(lr='auto', objective='distill')).",
        gradCall:
          "student.forward_backward(replayed, loss=losses.PPO(clip_low=0.2, clip_high=0.2))",
      },
    ],
    gotchas: [
      "Keep the replay buffer short (2–4 batches) so PPO importance ratios stay near 1.0 and staleness_max stays small.",
      "For prompt-baking tasks, PromptDistiller(teacher_mix_ratio=0.25) gives you built-in warm-start off-policy mixing without managing a buffer at all.",
    ],
    linesOfCode: 29,
    typicalBaselineLoc: "~1,100 LOC custom DistiLLM framework",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (20 GB) ← qwen/qwen3-14b",
        compute: "1× H100 (80 GB)",
        duration: "~10 min",
        estCost: "~$0.90",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (36 GB) ← qwen/qwen3-14b",
        compute: "1× H100 (80 GB)",
        duration: "~15 min",
        estCost: "~$1.45",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://HuggingFaceH4/no_robots",
        label: "No Robots Prompts",
        source: "Hugging Face (public)",
        examples: "9,500 prompts",
      },
    ],
    primitives: [
      {
        label: "Distillation guide",
        href: "/docs/training/recipes/distillation/",
      },
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from collections import deque
from datasets import load_dataset
from grad import Grad, OnPolicyDistiller, SnapshotTeacher, adapters, losses, optim

client = Grad()
prompts = [
    r["messages"][0]["content"]
    for r in load_dataset("HuggingFaceH4/no_robots", split="train[:1024]")
]
ppo = losses.PPO(clip_low=0.2, clip_high=0.2)
opt_spec = optim.AdamW(lr="auto", objective="distill")
replay_buf = deque(maxlen=4)

with (
    client.trainers.open_sampler("qwen/qwen3-14b", name="distillm-teacher", max_cost_usd=2.5) as t_sampler,
    t_sampler.snapshot() as t_snap,
    client.trainers.create(
        "qwen/qwen3-4b", name="distillm-4b", max_cost_usd=4.0, adapter=adapters.LoRA(rank=32)
    ) as student,
):
    distiller = OnPolicyDistiller(student, SnapshotTeacher(t_snap), mode="jsd", loss=ppo)
    for step, start in enumerate(range(0, len(prompts), 32)):
        if step % 2 == 0 or not replay_buf:
            res = distiller.step(
                prompts[start : start + 32],
                sample={"max_tokens": 256, "temperature": 1.0},
                optim=opt_spec,
            )
            replay_buf.append(res.batch)
            student.log_metrics(res.optim_step.step, {"loss": res.metrics["loss"], "replayed": 0.0})
        else:
            fb = student.forward_backward(replay_buf[-1], loss=ppo)
            opt = student.optim_step(opt_spec)
            student.log_metrics(opt.result().step, {"loss": fb.result().loss, "replayed": 1.0})
    artifact = student.export(name="distillm-4b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Run the adaptive-replay distillation script
python train.py

# 3. Monitor live step times and replay metrics
grad trainers watch distillm-4b`,
    dryRunOutput: `Trainer   trn_2e6c8f1a4b9d03e7f128c450 · distillm-4b (running)
Model     qwen/qwen3-4b ← SnapshotTeacher(qwen/qwen3-14b) · 2× replay buffer · PPO clip=0.2
Step 001  replayed=0  loss=-0.1184  step_s=5.8
Step 002  replayed=1  loss=-0.0942  step_s=1.4  (zero rollout/teacher calls)
Step 032  replayed=1  loss=-0.0231  step_s=1.4
Exported  distillm-4b@2026-12-01-1 (peft_lora · 1× H100 · ~$0.90)`,
    benchmarks: [
      {
        benchmark: "Speed & quality vs. pure on-policy",
        paperReported:
          "Up to 4.3× faster training than pure on-policy reverse KL with higher ROUGE-L",
        templateSetup:
          "No Robots · qwen/qwen3-4b ← qwen/qwen3-14b · JSD + 2× PPO replay",
      },
    ],
    bibtex: `@inproceedings{ko2024distillm,
  title={DistiLLM: Towards Streamlined Distillation for Large Language Models},
  author={Ko, Jongwoo and others},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "llmlingua-2",
    shortTitle: "LLMLingua-2",
    title: "LLMLingua-2: Data Distillation for Efficient Prompt Compression",
    authors: "Pan et al. (Microsoft Research)",
    year: 2024,
    arxivId: "2403.12968",
    arxivUrl: "https://arxiv.org/abs/2403.12968",
    category: "Distillation & Compression",
    oneLiner:
      "Distill verbose context-compression behavior into a tiny, ultra-fast model so long prompts shrink 2×–5× before hitting an expensive frontier LLM.",
    story:
      "Autoregressive perplexity-based prompt compressors are slow and drop critical context that appears later in a document. LLMLingua-2 reframed prompt compression as distilled compression learned from frontier-model outputs — cutting downstream prompt tokens 2×–5× at a fraction of the latency.",
    insight:
      "The original paper attaches a token-level binary keep/drop head to a bidirectional encoder (XLM-RoBERTa). Because grad's v0 Trainer trains causal LoRAs rather than custom token-classification encoder heads, you can achieve the same latency/cost win in grad today by baking a long prompt-compression instruction (or the long system prompt itself!) into qwen/qwen3-0.6b using PromptDistiller.",
    whyGrad:
      "PromptDistiller(student, system_prompt=..., teacher_weights='base', teacher_mix_ratio=0.25) distills a long instruction or compression rubric straight into a 0.6B LoRA on one GPU with zero extra teacher deployment — while keeping the exact bidirectional token-classifier architecture documented as a research reference.",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Token-level encoder keep/drop heads require custom PyTorch outside grad v0; PromptDistiller on qwen/qwen3-0.6b provides the live grad equivalent for prompt compression.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Open a tiny 0.6B student trainer",
        explanation:
          "qwen/qwen3-0.6b needs only 8 GB VRAM and serves at ultra-low latency as a front-end compressor or prompt-baked specialist.",
        gradCall:
          'client.trainers.create("qwen/qwen3-0.6b", name="prompt-compressor-06b", max_cost_usd=3.0)',
      },
      {
        title: "Bake compression rules with PromptDistiller",
        explanation:
          "The student rolls out without the verbose system prompt while its own base weights (teacher_weights='base') score those completions conditioned on the full compression rubric.",
        gradCall:
          'PromptDistiller(trainer, system_prompt=COMPRESSION_RUBRIC, teacher_weights="base", teacher_mix_ratio=0.25, mode="jsd")',
      },
      {
        title: "Export and run ahead of your frontier model",
        explanation:
          "Export the 0.6B LoRA and serve it on vLLM/SGLang, or use CartridgeRecipe when your static context fits in a 256-token PrefixKV.",
        gradCall:
          'trainer.export(name="prompt-compressor-06b").result().artifact',
      },
    ],
    gotchas: [
      "If you specifically need bidirectional per-token binary keep/drop logits (exact LLMLingua-2 XLM-RoBERTa), train that token-classification head directly in PyTorch/Transformers on microsoft/MeetingBank-LLMCompressed.",
      "Protect JSON keys, code identifiers, and numeric literals inside your compression rubric so downstream structured extraction stays lossless.",
    ],
    linesOfCode: 24,
    typicalBaselineLoc: "~750 LOC token-classification + chunking pipeline",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-0.6b",
        label: "qwen/qwen3-0.6b (ultra-fast compressor · 8 GB)",
        compute: "1× L4 / H100 (8 GB)",
        duration: "~6 min",
        estCost: "~$0.40",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-1.7b",
        label: "qwen/qwen3-1.7b (higher faithfulness · 12 GB)",
        compute: "1× L4 / H100 (12 GB)",
        duration: "~9 min",
        estCost: "~$0.65",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://microsoft/MeetingBank-LLMCompressed",
        label: "MeetingBank LLM-Compressed",
        source: "Hugging Face (public)",
        examples: "Long transcripts + distilled compressed prompts",
      },
    ],
    primitives: [
      {
        label: "Distillation guide",
        href: "/docs/training/recipes/distillation/",
      },
      {
        label: "Context Cartridges",
        href: "/docs/training/recipes/cartridges/",
      },
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from datasets import load_dataset
from grad import Grad, PromptDistiller, adapters, optim

COMPRESSION_RUBRIC = (
    "Compress the user passage to 35% of its length. Preserve every entity name, "
    "number, date, code identifier, and causal claim verbatim; drop filler and repetition."
)

client = Grad()
rows = list(load_dataset("microsoft/MeetingBank-LLMCompressed", split="train[:512]"))
prompts = [r["prompt"] for r in rows]

with client.trainers.create(
    "qwen/qwen3-0.6b",
    name="prompt-compressor-06b",
    max_cost_usd=3.0,
    adapter=adapters.LoRA(rank=32, merge_on_export=True),
) as trainer:
    distiller = PromptDistiller(
        trainer,
        system_prompt=COMPRESSION_RUBRIC,
        student_system_prompt="Compress:",
        teacher_weights="base",
        teacher_mix_ratio=0.25,
        mode="jsd",
    )
    for start in range(0, len(prompts), 16):
        res = distiller.step(
            prompts[start : start + 16],
            sample={"max_tokens": 256, "temperature": 1.0},
            optim=optim.AdamW(lr="auto", objective="distill"),
        )
        trainer.log_metrics(res.optim_step.step, {"kl_reverse": res.metrics["distill_kl_reverse"]})
    artifact = trainer.export(name="prompt-compressor-06b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Run PromptDistiller on qwen/qwen3-0.6b
python train.py

# 3. Monitor compression distillation live
grad trainers watch prompt-compressor-06b

# 4. Download the merged 0.6B compressor
grad artifacts download prompt-compressor-06b@latest --output ./prompt-compressor-06b`,
    dryRunOutput: `Trainer   trn_5f3a9d1c8e2b4076a19c3d82 · prompt-compressor-06b (running)
Model     qwen/qwen3-0.6b · PromptDistiller(teacher_weights=base, teacher_mix_ratio=0.25)
Step 001  kl_reverse=0.3910  loss=-0.0812  step_s=3.2
Step 032  kl_reverse=0.0745  loss=-0.0144  step_s=3.1
Exported  prompt-compressor-06b@2026-12-01-1 (merged_safetensors · 8 GB · ~$0.40)`,
    benchmarks: [
      {
        benchmark: "Compression ratio & latency",
        paperReported:
          "2×–5× prompt compression at 3–6× lower latency than perplexity compressors",
        templateSetup:
          "MeetingBank-LLMCompressed · PromptDistiller on qwen/qwen3-0.6b (research reference for XLM-RoBERTa head)",
      },
    ],
    bibtex: `@inproceedings{pan2024llmlingua2,
  title={LLMLingua-2: Data Distillation for Efficient and Faithful Task-Agnostic Prompt Compression},
  author={Pan, Zhuoshi and others},
  booktitle={ACL Findings},
  year={2024}
}`,
  },
];

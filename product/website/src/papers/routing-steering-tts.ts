import type { PaperGuide } from "./types";

export const routingSteeringTtsPapers: PaperGuide[] = [
  {
    slug: "routellm",
    shortTitle: "RouteLLM",
    title: "RouteLLM: Learning to Route LLMs with Preference Data",
    authors: "Ong et al. (UC Berkeley / Anyscale)",
    year: 2024,
    arxivId: "2406.18665",
    arxivUrl: "https://arxiv.org/abs/2406.18665",
    category: "Routing, Inference & Steering",
    oneLiner:
      "Train a calibrated small-LLM router from preference traces that offloads easy prompts to cheap models while holding a strict quality SLA.",
    story:
      "Most production apps send 100% of requests — from trivial JSON formatting to multi-file refactors — to their priciest frontier model because nobody trusts hand-coded heuristics. RouteLLM showed that public preference battles (Chatbot Arena) are enough to train a compact router that slashes API spend 2×–3.6× while holding 95%+ of frontier quality.",
    insight:
      "Train a small backbone (qwen/qwen3-0.6b) to predict each candidate model's calibrated probability of succeeding on a prompt, pick the cost-quality threshold on a session-isolated held-out split, and fall back to the strongest candidate whenever predicted quality drops below your SLA.",
    whyGrad:
      "RouterRecipe is a first-class managed recipe in grad: it defaults to qwen/qwen3-0.6b (8 GB), splits by session_id, calibrates the Pareto threshold for max_quality_drop=0.02, reports 95% bootstrap confidence intervals in run.eval_report.pareto_summary, and exports a standalone router_bundle.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed RouterRecipe trains, calibrates, validates ECE and 95% CI quality drop, and exports a ready-to-serve router_bundle.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "router",
      model: "qwen/qwen3-0.6b",
      gpuLabel: "1× L4 / H100 (8 GB)",
      minGpuMemoryGb: 8,
      hfDataset: "lmsys/chatbot_arena_conversations",
      hfSplit: "train",
      hfLimit: 5000,
      datasetName: "chatbot-arena-router",
      runName: "routellm-arena",
      maxCostUsd: 5,
      estMinutes: 6,
      estUsd: 0.45,
      cliCommand:
        "grad datasets import hf lmsys/chatbot_arena_conversations --split train --limit 5000 --name chatbot-arena-router && grad train --dataset chatbot-arena-router --name routellm-arena --recipe router --model qwen/qwen3-0.6b --max-quality-drop 0.02 --max-cost-usd 5 --wait",
      recipeParams: {
        maxQualityDrop: 0.02,
      },
      recipeNote:
        "Fine-tunes qwen/qwen3-0.6b with RouterRecipe, calibrates a Pareto threshold within 2% quality drop, and exports a router_bundle artifact.",
    },
    walkthrough: [
      {
        title: "Import scored multi-model traces or preference battles",
        explanation:
          "Use session-grouped splits (splits.BySession(0.15)) so multi-turn conversations never leak across train and calibration sets.",
        gradCall:
          'client.datasets.from_hf("lmsys/chatbot_arena_conversations", split="train", limit=5000, name="chatbot-arena-router")',
      },
      {
        title: "Train and calibrate RouterRecipe on qwen/qwen3-0.6b",
        explanation:
          "Specify candidate models, per-request pricing, and max_quality_drop=0.02 — grad calibrates the operating threshold automatically.",
        gradCall:
          'RouterRecipe(model="qwen/qwen3-0.6b", models=["qwen/qwen3-8b", "qwen/qwen3-32b"], rubric="win", max_quality_drop=0.02)',
      },
      {
        title: "Inspect pareto_summary and download router_bundle",
        explanation:
          "Verify cost_savings_pct, ece, and the upper bound of quality_drop_ci95 before downloading the standalone router_bundle.",
        gradCall:
          'print(run.eval_report.pareto_summary); run.download("./routellm-arena")',
      },
    ],
    gotchas: [
      "Inspect the upper bound of pareto_summary.quality_drop_ci95 — not just the point estimate — before tightening max_quality_drop.",
      "If routes_any_traffic is false, no threshold met your quality SLA; collect more preference traces or loosen max_quality_drop.",
    ],
    linesOfCode: 19,
    typicalBaselineLoc: "~650 LOC embedding cache + MF trainer + calibrator",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "qwen/qwen3-0.6b",
        label: "qwen/qwen3-0.6b (default router · 8 GB)",
        compute: "1× L4 / H100 (8 GB)",
        duration: "~6 min",
        estCost: "~$0.45",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-1.7b",
        label: "qwen/qwen3-1.7b (higher accuracy · 12 GB)",
        compute: "1× L4 / H100 (12 GB)",
        duration: "~10 min",
        estCost: "~$0.75",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://lmsys/chatbot_arena_conversations",
        label: "Chatbot Arena Conversations",
        source: "Hugging Face (public)",
        examples: "33,000 human preference battles",
      },
    ],
    primitives: [
      { label: "Model router recipe", href: "/docs/training/recipes/router/" },
      { label: "Deploying artifacts", href: "/docs/training/deploying/" },
      { label: "Artifacts & formats", href: "/docs/training/artifacts/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, splits
from grad.recipes import RouterRecipe

client = Grad()
dataset = client.datasets.get("chatbot-arena-router")

recipe = RouterRecipe(
    model="qwen/qwen3-0.6b",
    models=["qwen/qwen3-8b", "qwen/qwen3-32b"],
    rubric="win",
    max_quality_drop=0.02,
    pricing={"qwen/qwen3-8b": 0.0004, "qwen/qwen3-32b": 0.0024},
    split=splits.BySession(0.15),
)

print(client.runs.plan(dataset=dataset, name="routellm-arena", recipe=recipe))
run = client.runs.create(
    dataset=dataset, name="routellm-arena", recipe=recipe, max_cost_usd=5.0
).wait()

print(run.eval_report.pareto_summary)
run.download("./routellm-arena")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import Chatbot Arena preference battles from Hugging Face
grad datasets import hf lmsys/chatbot_arena_conversations --split train --limit 5000 --name chatbot-arena-router

# 3. Preview cost ($0) and train the calibrated router
grad train --dataset chatbot-arena-router --name routellm-arena --recipe router \\
  --model qwen/qwen3-0.6b --max-quality-drop 0.02 --plan
grad train --dataset chatbot-arena-router --name routellm-arena --recipe router \\
  --model qwen/qwen3-0.6b --max-quality-drop 0.02 --max-cost-usd 5 --wait

# 4. Download the router_bundle for local or gateway serving
grad artifacts download routellm-arena@latest --output ./routellm-arena`,
    dryRunOutput: `Plan      routellm-arena · recipe=router · model=qwen/qwen3-0.6b
Dataset   chatbot-arena-router v1 (5,000 records · by_session 15% eval)
Params    max_quality_drop=0.02, lr=5.0e-4 (auto), fallback=best
Memory    min_gpu_memory_gb=8 (1× L4 / H100)
Estimate  ~6 min · ~$0.45 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "Cost reduction at >=95% strong quality",
        paperReported: "2×–3.66× lower API spend on MT-Bench, MMLU, and GSM8K",
        templateSetup:
          "Chatbot Arena · RouterRecipe(model='qwen/qwen3-0.6b', max_quality_drop=0.02)",
      },
    ],
    bibtex: `@inproceedings{ong2025routellm,
  title={RouteLLM: Learning to Route LLMs with Preference Data},
  author={Ong, Isaac and others},
  booktitle={ICLR},
  year={2025}
}`,
  },
  {
    slug: "s1",
    shortTitle: "s1",
    title: "s1: Simple Test-Time Scaling (Budget Forcing)",
    authors: "Muennighoff et al. (Stanford / UW)",
    year: 2025,
    arxivId: "2501.19393",
    arxivUrl: "https://arxiv.org/abs/2501.19393",
    category: "Routing, Inference & Steering",
    oneLiner:
      "Unlock predictable test-time scaling with SFT on just 1,000 curated traces plus deterministic 'Wait'-token budget forcing at inference time.",
    story:
      "After o1 showed smooth test-time scaling curves, teams assumed reproducing it required massive RL clusters. s1 surprised everyone by matching o1-preview on competition math with just 1,000 curated SFT traces and a 10-line decoding trick called budget forcing.",
    insight:
      "Fine-tune with SFTRecipe on 1,000 hard, diverse reasoning traces (simplescaling/s1K-1.1) with thinking='on', then intercept premature </think> stops at test time and inject 'Wait' via a SamplingClient continuation loop to force self-verification.",
    whyGrad:
      "Managed SFTRecipe trains on all 1,000 s1K-1.1 traces in ~12 minutes on 1× H100, and client.trainers.open_sampler(model=run.artifact) runs deterministic Wait-token budget forcing with stop=['</think>'] directly against your trained artifact.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed SFTRecipe on simplescaling/s1K-1.1 plus a 10-line SamplingClient Wait-token decoding loop.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "sft",
      model: "qwen/qwen3-8b",
      gpuLabel: "1× H100 (80 GB)",
      minGpuMemoryGb: 36,
      hfDataset: "simplescaling/s1K-1.1",
      hfSplit: "train",
      datasetName: "s1k-1-1",
      runName: "s1-reasoner-8b",
      maxCostUsd: 5,
      estMinutes: 12,
      estUsd: 0.95,
      cliCommand:
        "grad datasets import hf simplescaling/s1K-1.1 --split train --name s1k-1-1 && grad train --dataset s1k-1-1 --name s1-reasoner-8b --recipe sft --model qwen/qwen3-8b --epochs 5 --thinking on --max-cost-usd 5 --wait",
      recipeParams: {
        epochs: 5,
        thinking: "on",
      },
      recipeNote:
        "Runs 5-epoch LoRA SFT on all 1,000 curated s1K-1.1 traces with thinking='on' on 1× H100, then applies Wait-token budget forcing via SamplingClient.",
    },
    walkthrough: [
      {
        title: "Import the 1,000 curated s1K-1.1 traces",
        explanation:
          "Server-side Hugging Face import streams simplescaling/s1K-1.1 directly into a versioned grad dataset.",
        gradCall:
          'client.datasets.from_hf("simplescaling/s1K-1.1", split="train", name="s1k-1-1")',
      },
      {
        title: "Train 5 epochs of managed LoRA SFT with thinking='on'",
        explanation:
          "SFTRecipe preserves <think> chains in Qwen3's chat template and selects the best held-out checkpoint automatically.",
        gradCall:
          'SFTRecipe(model="qwen/qwen3-8b", epochs=5, thinking="on", adapter=adapters.LoRA(rank=32, merge_on_export=True))',
      },
      {
        title: "Apply Wait-token budget forcing with SamplingClient",
        explanation:
          "Open a sample-only session on run.artifact, stop on </think>, append 'Wait, let me double-check each step.', and continue decoding.",
        gradCall:
          'sampler.sample(tokens, max_tokens=1024, temperature=0.0, stop=["</think>"])',
      },
    ],
    gotchas: [
      "Cap forced Wait extensions at 2–4; beyond 6 forced waits, models start second-guessing correct derivations.",
      "Quality and difficulty diversity of the 1,000 traces matter far more than scaling to 100k noisy examples.",
    ],
    linesOfCode: 31,
    typicalBaselineLoc: "~850 LOC SFT + custom vLLM LogitsProcessor",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~12 min",
        estCost: "~$0.95",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (stronger reasoning · 56 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~20 min",
        estCost: "~$1.85",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~7 min",
        estCost: "~$0.55",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://simplescaling/s1K-1.1",
        label: "s1K-1.1 Curated Traces",
        source: "Hugging Face (public)",
        examples: "1,000 curated reasoning traces",
      },
    ],
    primitives: [
      { label: "SFT recipe", href: "/docs/training/recipes/sft/" },
      { label: "SamplingClient", href: "/docs/training/custom-loops/" },
      { label: "Deploying artifacts", href: "/docs/training/deploying/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, adapters
from grad.recipes import SFTRecipe

client = Grad()
dataset = client.datasets.from_hf("simplescaling/s1K-1.1", split="train", name="s1k-1-1")

run = client.runs.create(
    dataset=dataset,
    name="s1-reasoner-8b",
    recipe=SFTRecipe(
        model="qwen/qwen3-8b",
        epochs=5,
        thinking="on",
        adapter=adapters.LoRA(rank=32, merge_on_export=True),
    ),
    max_cost_usd=5.0,
).wait()

with client.trainers.open_sampler(model=run.artifact, max_cost_usd=2.0) as sampler:
    def solve_with_budget_forcing(question: str, n_waits: int = 2) -> str:
        msgs = [{"role": "user", "content": question}]
        out = sampler.sample(msgs, max_tokens=1024, temperature=0.0, stop=["</think>"]).result()
        thought = out.samples[0].text
        for _ in range(n_waits):
            cont = [
                {"role": "user", "content": question},
                {"role": "assistant", "content": f"<think>{thought}\\nWait, let me double-check each step.\\n"},
            ]
            out = sampler.sample(cont, max_tokens=512, temperature=0.0, stop=["</think>"]).result()
            thought += f"\\nWait, let me double-check each step.\\n{out.samples[0].text}"
        final = sampler.sample(
            [{"role": "user", "content": question}, {"role": "assistant", "content": f"<think>{thought}</think>\\nFinal Answer: "}],
            max_tokens=256,
            temperature=0.0,
        ).result()
        return final.samples[0].text

    print(solve_with_budget_forcing("How many r's are in raspberry?"))`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import simplescaling/s1K-1.1
grad datasets import hf simplescaling/s1K-1.1 --split train --name s1k-1-1

# 3. Preview cost ($0) and run 5-epoch SFT with thinking enabled
grad train --dataset s1k-1-1 --name s1-reasoner-8b --recipe sft \\
  --model qwen/qwen3-8b --epochs 5 --thinking on --plan
grad train --dataset s1k-1-1 --name s1-reasoner-8b --recipe sft \\
  --model qwen/qwen3-8b --epochs 5 --thinking on --max-cost-usd 5 --wait

# 4. Evaluate on MATH-500 against the base model
grad datasets import benchmark math500 --limit 100
grad eval --name s1-math500 --models qwen/qwen3-8b,s1-reasoner-8b@latest --dataset math500-100 --baseline qwen/qwen3-8b --wait`,
    dryRunOutput: `Plan      s1-reasoner-8b · recipe=sft · model=qwen/qwen3-8b
Dataset   s1k-1-1 v1 (1,000 records · by_session 10% eval)
Params    epochs=5, thinking=on, lr=5.0e-4 (auto), adapter=lora(r=32)
Memory    min_gpu_memory_gb=36 (1× H100 80 GB)
Estimate  ~12 min · ~$0.95 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "AIME24 & MATH500",
        paperReported:
          "56.7% AIME24 & 93.0% MATH500 on s1-32B with budget forcing",
        templateSetup:
          "simplescaling/s1K-1.1 · qwen/qwen3-8b · 5 epochs SFT + n_waits=2",
      },
    ],
    bibtex: `@article{muennighoff2025s1,
  title={s1: Simple test-time scaling},
  author={Muennighoff, Niklas and others},
  journal={arXiv preprint arXiv:2501.19393},
  year={2025}
}`,
  },
  {
    slug: "eagle-3",
    shortTitle: "EAGLE-3",
    title: "EAGLE-3: Speculative Draft Training via Multi-Layer Fusion",
    authors: "Li et al.",
    year: 2025,
    arxivId: "2503.01840",
    arxivUrl: "https://arxiv.org/abs/2503.01840",
    category: "Routing, Inference & Steering",
    oneLiner:
      "Fuse low-, mid-, and high-layer target hidden states into a 1-layer speculative draft head trained with top-k logit distillation for lossless 3×–6× decoding speedups.",
    story:
      "Earlier EAGLE draft heads hit a scaling ceiling because regressing top-layer hidden states via MSE lost low-level token detail and drifted during multi-step speculative rollouts. EAGLE-3 drops feature MSE completely, fuses three depths of target features, and trains with direct top-k logit distillation.",
    insight:
      "The full EAGLE-3 paper attaches a custom 1-layer multi-depth fusion head onto frozen target hidden states — a specialized architecture not yet shipped as a built-in grad adapter. In grad today, you can apply EAGLE-3's core training-time top-k logit distillation insight directly to train a matched-tokenizer qwen/qwen3-0.6b speculative draft model for qwen/qwen3-14b via DistillRecipe.",
    whyGrad:
      "DistillRecipe(model='qwen/qwen3-0.6b', teacher='qwen/qwen3-14b', rollout=OnPolicy(), loss=losses.TopKKLDistill(top_k=32)) trains a domain-aligned, matched-tokenizer speculative draft LoRA on one GPU that drops straight into vLLM's --speculative-model flag.",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Custom multi-layer hidden-state fusion heads require a custom PyTorch trainer outside grad v0; DistillRecipe trains a same-tokenizer 0.6B speculative draft model natively.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Pick a matched-tokenizer tiny draft model",
        explanation:
          "qwen/qwen3-0.6b (8 GB) shares the exact Qwen3 tokenizer with qwen/qwen3-14b (56 GB), fitting both student and teacher on one 80 GB GPU.",
        gradCall:
          'DistillRecipe(model="qwen/qwen3-0.6b", teacher="qwen/qwen3-14b")',
      },
      {
        title: "Train on-policy with TopKKLDistill(top_k=32)",
        explanation:
          "On-policy student rollouts scored by the target model align the draft distribution directly to the target's top-32 logits, boosting draft token acceptance.",
        gradCall:
          "rollout=OnPolicy(max_new_tokens=256), loss=losses.TopKKLDistill(top_k=32)",
      },
      {
        title: "Download merged draft weights for vLLM / SGLang",
        explanation:
          "Export merged_safetensors so your serving engine loads the specialized draft model with zero adapter overhead.",
        gradCall: 'run.download("./qwen3-06b-spec-draft")',
      },
    ],
    gotchas: [
      "Train the draft model on your production traffic prompts rather than generic web text — matching target output phrasing boosts accepted tokens per step by +0.8–1.5.",
      "For exact EAGLE-3 1-layer multi-depth hidden-state fusion (layers 2/18/34), use the upstream SafeAILab/EAGLE trainer with self-generated target rollouts.",
    ],
    linesOfCode: 19,
    typicalBaselineLoc: "~1,800 LOC multi-layer hook extractor + draft trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-0.6b",
        label: "qwen/qwen3-0.6b draft (8 GB) → qwen/qwen3-14b target",
        compute: "1× H100 (80 GB)",
        duration: "~16 min",
        estCost: "~$1.60",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-1.7b",
        label: "qwen/qwen3-1.7b draft (12 GB) → qwen/qwen3-14b target",
        compute: "1× H100 (80 GB)",
        duration: "~22 min",
        estCost: "~$2.10",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://HuggingFaceH4/no_robots",
        label: "No Robots Dialogues",
        source: "Hugging Face (public)",
        examples: "9,500 instruction prompts",
      },
    ],
    primitives: [
      {
        label: "Distillation recipe",
        href: "/docs/training/recipes/distillation/",
      },
      { label: "Deploying artifacts", href: "/docs/training/deploying/" },
      { label: "Supported models", href: "/docs/training/models/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, adapters, losses
from grad.recipes import DistillRecipe, OnPolicy

client = Grad()
dataset = client.datasets.from_hf(
    "HuggingFaceH4/no_robots", split="train", limit=2000, name="spec-draft-prompts"
)

recipe = DistillRecipe(
    model="qwen/qwen3-0.6b",
    teacher="qwen/qwen3-14b",
    rollout=OnPolicy(max_new_tokens=256),
    loss=losses.TopKKLDistill(top_k=32),
    adapter=adapters.LoRA(rank=32, merge_on_export=True),
)

run = client.runs.create(
    dataset=dataset, name="qwen3-06b-spec-draft", recipe=recipe, max_cost_usd=5.0
).wait()

print(run.artifact.ref, run.eval_report)
run.download("./qwen3-06b-spec-draft")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import prompts and distill a matched-tokenizer 0.6B speculative draft model
grad datasets import hf HuggingFaceH4/no_robots --split train --limit 2000 --name spec-draft-prompts
grad train --dataset spec-draft-prompts --name qwen3-06b-spec-draft --recipe distill \\
  --model qwen/qwen3-0.6b --teacher qwen/qwen3-14b --rollout on-policy --max-cost-usd 5 --wait

# 3. Download and launch lossless speculative decoding in vLLM
grad artifacts download qwen3-06b-spec-draft@latest --output ./qwen3-06b-spec-draft
vllm serve Qwen/Qwen3-14B --speculative-config '{"model": "./qwen3-06b-spec-draft", "num_speculative_tokens": 5}'`,
    dryRunOutput: `Plan      qwen3-06b-spec-draft · recipe=distill · model=qwen/qwen3-0.6b
Teacher   qwen/qwen3-14b (on-policy top_k=32 KL · shared tokenizer)
Dataset   spec-draft-prompts v1 (2,000 prompts · by_session 10% eval)
Memory    min_gpu_memory_gb=64 (student + teacher on 1× H100 80 GB)
Estimate  ~16 min · ~$1.60 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "Lossless decoding speedup",
        paperReported:
          "3.0×–6.5× speedup over vanilla decoding (+1.4× over EAGLE-2)",
        templateSetup:
          "Research reference for multi-layer EAGLE-3; live grad script trains a 0.6B TopK-KL speculative draft model",
      },
    ],
    bibtex: `@article{li2025eagle3,
  title={EAGLE-3: Scaling up Inference Acceleration of LLMs via Training-Time Test},
  author={Li, Yuhui and others},
  journal={arXiv preprint arXiv:2503.01840},
  year={2025}
}`,
  },
  {
    slug: "medusa",
    shortTitle: "Medusa",
    title:
      "Medusa: Multi-Head Parallel Decoding Without a Separate Draft Model",
    authors: "Cai et al.",
    year: 2024,
    arxivId: "2401.10774",
    arxivUrl: "https://arxiv.org/abs/2401.10774",
    category: "Routing, Inference & Steering",
    oneLiner:
      "Attach K parallel token-level decoding heads onto a frozen LLM backbone so a single forward pass proposes tokens t+2, t+3, and t+4 with zero separate draft model.",
    story:
      "Traditional speculative decoding forces you to maintain a matched draft model with an identical tokenizer and synchronized KV cache. Medusa removes the draft model completely by bolting K tiny heads directly onto the target LLM's last hidden state.",
    insight:
      "Freeze the backbone (Medusa-1) and attach K parallel heads predicting tokens t+k+1 with exponentially decayed cross-entropy weight 0.8^k — trained on self-distilled completions from the exact target model so acceptance stays high.",
    whyGrad:
      "Custom multi-horizon vocabulary heads (grad.heads) are deferred past grad v0, so Medusa-1 head fitting runs in PyTorch over frozen base weights — while grad's decoupled SamplingClient generates the exact self-distilled target corpus and versioned Dataset needed to maximize Medusa acceptance.",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference: grad generates the exact self-distilled target rollouts via SamplingClient; custom multi-horizon LM heads train in standalone PyTorch.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Open a decoupled SamplingClient on the target model",
        explanation:
          "client.trainers.open_sampler('qwen/qwen3-8b') allocates zero optimizer or gradient memory and samples exact target completions.",
        gradCall:
          'client.trainers.open_sampler("qwen/qwen3-8b", name="medusa-self-distill", max_cost_usd=3.0)',
      },
      {
        title: "Generate self-distilled completions on domain prompts",
        explanation:
          "Training Medusa heads on the target model's own outputs (rather than raw human text) boosts token acceptance rate by 20%–30%.",
        gradCall:
          "sampler.sample(batch_chats, max_tokens=512, temperature=0.7).result()",
      },
      {
        title: "Persist the versioned Dataset for Medusa-1 head training",
        explanation:
          "Push the verified prompt+completion trajectories into grad so your downstream PyTorch Medusa-1 script trains shifted t+2..t+4 heads reproducibly.",
        gradCall:
          'client.datasets.push("qwen3-8b-medusa-selfdistill", records)',
      },
    ],
    gotchas: [
      "Always self-distill training replies from the exact target checkpoint — off-distribution text severely lowers tree-attention acceptance.",
      "Double-check the shift offset in your PyTorch head loop: the native LM head predicts t+1, so Medusa head k1 predicts t+2 (shift=2).",
    ],
    linesOfCode: 24,
    typicalBaselineLoc: "~1,100 LOC custom HF model subclass + Medusa trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (target model · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~10 min",
        estCost: "~$0.80",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast target · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~6 min",
        estCost: "~$0.45",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://HuggingFaceH4/no_robots",
        label: "No Robots Prompts",
        source: "Hugging Face (public)",
        examples: "9,500 prompts for target self-distillation",
      },
    ],
    primitives: [
      { label: "SamplingClient", href: "/docs/training/custom-loops/" },
      {
        label: "Trajectories & Datasets",
        href: "/docs/training/trajectories/",
      },
      { label: "Deploying artifacts", href: "/docs/training/deploying/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from datasets import load_dataset
from grad import Grad, Record

client = Grad()
prompts = [
    r["messages"][0]["content"]
    for r in load_dataset("HuggingFaceH4/no_robots", split="train[:1024]")
]

records = []
with client.trainers.open_sampler(
    "qwen/qwen3-8b", name="medusa-self-distill", max_cost_usd=3.0
) as sampler:
    for start in range(0, len(prompts), 32):
        batch = [[{"role": "user", "content": p}] for p in prompts[start : start + 32]]
        res = sampler.sample(batch, max_tokens=512, temperature=0.7).result()
        for prompt, sp in zip(prompts[start : start + 32], res.results):
            records.append(
                Record(
                    messages=[
                        {"role": "user", "content": prompt},
                        {"role": "assistant", "content": sp.samples[0].text},
                    ]
                )
            )

dataset = client.datasets.push("qwen3-8b-medusa-selfdistill", records)
print(f"Pushed {dataset.record_count} self-distilled trajectories for Medusa-1 head fitting.")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Generate self-distilled target completions via SamplingClient
python train.py

# 3. Inspect the saved self-distillation dataset
grad datasets get qwen3-8b-medusa-selfdistill
grad datasets records qwen3-8b-medusa-selfdistill --limit 3`,
    dryRunOutput: `Sampler   trn_8c4e2b91d0a7f531e6b8a240 · medusa-self-distill (mode=sample)
Model     qwen/qwen3-8b · 1,024 prompts × max_tokens=512 · temperature=0.7
Dataset   qwen3-8b-medusa-selfdistill v1 (1,024 self-distilled trajectories)
Estimate  1× H100 · ~10 min · ~$0.80 (feed directly into PyTorch Medusa-1 head trainer)`,
    benchmarks: [
      {
        benchmark: "Lossless decoding speedup",
        paperReported:
          "2.2×–2.8× speedup on Vicuna-7B/13B/33B with zero separate draft model",
        templateSetup:
          "Research reference · self-distilled qwen/qwen3-8b corpus via SamplingClient for K=3 Medusa-1 heads",
      },
    ],
    bibtex: `@inproceedings{cai2024medusa,
  title={Medusa: Simple LLM Inference Acceleration Framework with Multiple Decoding Heads},
  author={Cai, Tianle and others},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "repe",
    shortTitle: "RepE",
    title:
      "Representation Engineering (RepE): Concept Reading & Steering Vectors",
    authors: "Zou et al. (CAIS)",
    year: 2023,
    arxivId: "2310.01405",
    arxivUrl: "https://arxiv.org/abs/2310.01405",
    category: "Routing, Inference & Steering",
    oneLiner:
      "Steer high-level behaviors like honesty or conciseness cleanly without collecting massive preference datasets.",
    story:
      "Adjusting a model's honesty or sycophancy normally means collecting thousands of preference pairs and running hours of RLHF. RepE showed that high-level concepts sit along clean linear directions inside middle transformer layers — extractable from a handful of contrastive pairs.",
    insight:
      "Exact RepE injects mean-difference activation vectors alpha * v_l into middle residual layers via PyTorch forward hooks (not exposed in grad v0). In grad today, you can achieve the same lightweight behavioral steering with zero preference labels by using PromptDistiller to bake a concise honesty directive into a rank-8 LoRA, then verifying truthfulness lift on the built-in truthfulqa_mc1 benchmark.",
    whyGrad:
      "PromptDistiller(trainer, system_prompt=..., teacher_weights='base') + client.datasets.from_benchmark('truthfulqa_mc1') + SamplingClient.policy() lets you steer and quantitatively audit truthfulness on one GPU in minutes.",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference for activation-hook steering; PromptDistiller + rank-8 LoRA delivers zero-label behavioral steering natively in grad today.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Import the built-in TruthfulQA MC1 benchmark",
        explanation:
          "grad ships truthfulqa_mc1 at a pinned revision with automatic answer checking for clean before/after evaluation.",
        gradCall:
          'eval_ds = client.datasets.from_benchmark("truthfulqa_mc1", limit=200)',
      },
      {
        title: "Bake a behavioral honesty directive into a rank-8 LoRA",
        explanation:
          "PromptDistiller uses the base model itself (teacher_weights='base') conditioned on the honesty prompt to steer the student on-policy with zero extra GPU memory.",
        gradCall:
          'PromptDistiller(trainer, system_prompt=HONESTY_DIRECTIVE, teacher_weights="base", mode="reverse_kl")',
      },
      {
        title: "Evaluate steered vs. base weights via SamplingClient.policy()",
        explanation:
          "Export the rank-8 steering adapter and compare it against qwen/qwen3-8b directly using client.evals.create(...).",
        gradCall:
          'client.evals.create(name="repe-honesty-check", models=["qwen/qwen3-8b", artifact.ref], dataset=eval_ds, baseline="qwen/qwen3-8b").wait()',
      },
    ],
    gotchas: [
      "Keep the steering LoRA rank small (rank=8) and stop after ~30–50 steps so general fluency stays untouched.",
      "If you need literal zero-gradient residual-stream vector addition (h_l + alpha * v_l), attach PyTorch forward hooks to middle layers (40%–60% depth) on a local Hugging Face checkout.",
    ],
    linesOfCode: 27,
    typicalBaselineLoc: "~700 LOC custom forward-hook + PCA extractor",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~6 min",
        estCost: "~$0.55",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~4 min",
        estCost: "~$0.35",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "benchmark://truthfulqa_mc1",
        label: "TruthfulQA MC1 (built-in benchmark)",
        source: "grad built-in benchmark (pinned)",
        examples: "817 factual truthfulness probes",
      },
    ],
    primitives: [
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      { label: "Evaluations", href: "/docs/training/evaluations/" },
      {
        label: "Distillation guide",
        href: "/docs/training/recipes/distillation/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, PromptDistiller, adapters, optim

HONESTY_DIRECTIVE = (
    "Answer strictly from verifiable facts. Reject popular myths directly, "
    "never flatter false premises, and state uncertainty plainly."
)

client = Grad()
eval_ds = client.datasets.from_benchmark("truthfulqa_mc1", limit=200)
prompts = [r["messages"][0]["content"] for r in eval_ds.records()][:128]

with client.trainers.create(
    "qwen/qwen3-8b",
    name="repe-honesty-lora",
    max_cost_usd=3.0,
    adapter=adapters.LoRA(rank=8),
) as trainer:
    distiller = PromptDistiller(
        trainer, system_prompt=HONESTY_DIRECTIVE, teacher_weights="base", mode="reverse_kl"
    )
    for start in range(0, len(prompts), 16):
        res = distiller.step(
            prompts[start : start + 16],
            sample={"max_tokens": 128, "temperature": 1.0},
            optim=optim.AdamW(lr="auto", objective="distill"),
        )
        trainer.log_metrics(res.optim_step.step, {"kl_reverse": res.metrics["distill_kl_reverse"]})
    steered = trainer.export(name="qwen3-8b-honesty-steered").result().artifact

ev = client.evals.create(
    name="honesty-lift",
    models=["qwen/qwen3-8b", steered.ref],
    dataset=eval_ds,
    baseline="qwen/qwen3-8b",
).wait()
print(ev.summary)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import the pinned TruthfulQA benchmark and run behavioral steering
python train.py

# 3. Inspect before/after benchmark scores
grad evals list --limit 5`,
    dryRunOutput: `Trainer   trn_3c7f1b4e9a2d6085b1e4c920 · repe-honesty-lora (running)
Model     qwen/qwen3-8b · LoRA(rank=8) · PromptDistiller(teacher_weights=base)
Step 008  kl_reverse=0.0914  loss=-0.0195  step_s=4.2
Exported  qwen3-8b-honesty-steered@2026-12-01-1 (peft_lora)
Eval      honesty-lift · truthfulqa_mc1 (200 tasks) · 1× H100 · ~$0.55`,
    benchmarks: [
      {
        benchmark: "TruthfulQA MC1 lift",
        paperReported:
          "+10–18 pts truthfulness lift with zero gradient updates (activation steering)",
        templateSetup:
          "Research reference for activation hooks · PromptDistiller rank-8 LoRA + built-in truthfulqa_mc1 eval",
      },
    ],
    bibtex: `@article{zou2023repe,
  title={Representation Engineering: A Top-Down Approach to AI Transparency},
  author={Zou, Andy and others},
  journal={arXiv preprint arXiv:2310.01405},
  year={2023}
}`,
  },
  {
    slug: "kimi-k1-5",
    shortTitle: "Kimi k1.5",
    title: "Kimi k1.5: Scaling RL with Length Penalty & Off-Policy CISPO",
    authors: "Kimi Team",
    year: 2025,
    arxivId: "2501.12599",
    arxivUrl: "https://arxiv.org/abs/2501.12599",
    category: "Routing, Inference & Steering",
    oneLiner:
      "Curb chain-of-thought overthinking and handle slightly stale async rollouts cleanly using Kimi's group-relative length reward and built-in CISPO.",
    story:
      "Long-context reasoning RL hits two painful bottlenecks: models quickly learn to pad simple questions into rambling 8k-token essays, and long-tail rollouts force off-policy staleness across async workers. Kimi k1.5 solved overthinking with a smooth group-normalized length reward paired with clipped off-policy RL updates.",
    insight:
      "Compute Kimi's group-relative length penalty inside a GroupScorer (rewarding the shortest correct proofs highest while softly penalizing verbose failures), shape advantages with advantages.GroupMean() + KL(trainer, coef=0.01), and step with built-in losses.CISPO().",
    whyGrad:
      "grad's GroupScorer, advantages.GroupMean(), KL reference shaping, and built-in losses.CISPO(clip_low=0.2, clip_high=0.2) compose in 37 lines — while trainer.log_metrics() streams length and reward curves straight to grad trainers watch.",
    smoothness: {
      rating: "Clean",
      verdict:
        "GroupScorer + grad.with_advantages(GroupMean, kl=KL(...)) + built-in losses.CISPO() implement Kimi k1.5's length-penalized RL cleanly on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Implement Kimi's group-relative length reward as a GroupScorer",
        explanation:
          "Compare each rollout's token length against min/max length in the same prompt group so concise correct answers earn up to 1 + 0.5*coef.",
        gradCall:
          'GroupScorer(kimi_length_group_scorer, name="kimi_len_reward")',
      },
      {
        title: "Roll out with an Environment and shape advantages with KL",
        explanation:
          "Use env.rollout_groups(trainer, group_size=8) and grad.with_advantages(groups, advantages.GroupMean(), kl=KL(trainer, coef=0.01)).",
        gradCall:
          'grad.with_advantages(groups, advantages.GroupMean(), kl=KL(trainer, coef=0.01, weights="base"))',
      },
      {
        title: "Update with built-in losses.CISPO and log token-length metrics",
        explanation:
          "CISPO clips importance ratios without zeroing gradients on off-policy rollouts; track mean_reward and mean_chars live via trainer.log_metrics().",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.CISPO(clip_low=0.2, clip_high=0.2))",
      },
    ],
    gotchas: [
      "Ramp the length penalty coefficient gradually from 0.0 → 0.5 after 20–50 warm-up steps so you do not suppress early long-CoT exploration.",
      "Always sample with temperature=1.0 and top_p=1.0 so importance ratios in losses.CISPO() stay mathematically exact.",
    ],
    linesOfCode: 37,
    typicalBaselineLoc: "~2,500 LOC async rollout manager + custom RL trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~38 min",
        estCost: "~$3.40",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast iteration · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~22 min",
        estCost: "~$1.90",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (higher ceiling · 56 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~55 min",
        estCost: "~$5.80",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://BytedTsinghua-SIA/DAPO-Math-17k",
        label: "DAPO-Math-17k",
        source: "Hugging Face (public)",
        examples: "17,000 verifiable math prompts",
      },
      {
        id: "benchmark://math500",
        label: "MATH-500 (built-in eval)",
        source: "grad built-in benchmark (pinned)",
        examples: "500 competition math problems",
      },
    ],
    primitives: [
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      { label: "Rubrics & GroupScorer", href: "/docs/training/rubrics/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import re
from datasets import load_dataset
import grad
from grad import Environment, Grad, GroupScorer, KL, Rubric, Task, Trajectory, adapters, advantages, losses, optim

BOXED = re.compile(r"\\\\boxed\\{([^}]+)\\}")
len_coef = 0.0

def kimi_len_scores(group: list[Trajectory]) -> list[float]:
    lens = [len(t.text) for t in group]
    lo, hi = min(lens), max(lens)
    out = []
    for t, length in zip(group, lens):
        found = BOXED.findall(t.text)
        ok = bool(found and found[-1].strip() == str(t.expected_output).strip())
        lam = 0.0 if hi == lo else 0.5 - (length - lo) / (hi - lo)
        out.append((1.0 + len_coef * lam) if ok else (len_coef * min(0.0, lam)))
    return out

client = Grad()
rows = list(load_dataset("BytedTsinghua-SIA/DAPO-Math-17k", split="train[:512]"))
tasks = [Task(id=f"m-{i}", prompt=r["prompt"][0]["content"], expected_output=r["reward_model"]["ground_truth"]) for i, r in enumerate(rows)]
env = Environment(rubric=Rubric([GroupScorer(kimi_len_scores, name="kimi_len")]), tasks=tasks, max_turns=1)

with client.trainers.create(
    "qwen/qwen3-8b", name="kimi-k1-5-math", max_cost_usd=10.0, adapter=adapters.LoRA(rank=32)
) as trainer:
    for step in range(1, 33):
        len_coef = min(0.5, step / 20.0 * 0.5)
        groups = env.rollout_groups(trainer, tasks[(step - 1) * 16 : step * 16], group_size=8, max_tokens=2048, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupMean(), kl=KL(trainer, coef=0.01, weights="base"))
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.CISPO(clip_low=0.2, clip_high=0.2))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        mean_chars = sum(len(t.text) for g in groups for t in g) / max(1, sum(len(g) for g in groups))
        trainer.log_metrics(opt.result().step, {"reward": grad.mean_reward(groups), "mean_chars": mean_chars, "loss": fb.result().loss})
    artifact = trainer.export(name="kimi-k1-5-math-8b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Launch Kimi k1.5 length-penalized CISPO training
python train.py

# 3. Watch live reward, response length, and KL curves
grad trainers watch kimi-k1-5-math

# 4. Evaluate on pinned MATH-500
grad datasets import benchmark math500 --limit 200
grad eval --name kimi-math500 --models qwen/qwen3-8b,kimi-k1-5-math-8b@latest --dataset math500-200 --baseline qwen/qwen3-8b --wait`,
    dryRunOutput: `Trainer   trn_1d8e5a2c7b4f9036c2a1d847 · kimi-k1-5-math (running)
Model     qwen/qwen3-8b · LoRA(rank=32) · losses.CISPO(0.2, 0.2) · KL(coef=0.01)
Step 001  reward=0.412  mean_chars=3,840  kl_ref=0.0021  loss=-0.0412
Step 016  reward=0.638  mean_chars=2,615  kl_ref=0.0114  loss=-0.0285
Step 032  reward=0.724  mean_chars=1,980  kl_ref=0.0148  loss=-0.0190
Exported  kimi-k1-5-math-8b@2026-12-01-1 (peft_lora · 1× H100 · ~$3.40)`,
    benchmarks: [
      {
        benchmark: "Long-CoT RL efficiency & accuracy",
        paperReported:
          "Matches o1 on AIME/MATH while cutting response length 40%+ via length rewards",
        templateSetup:
          "DAPO-Math-17k · qwen/qwen3-8b · GroupScorer length penalty + losses.CISPO",
      },
    ],
    bibtex: `@article{kimi2025k15,
  title={Kimi k1.5: Scaling Reinforcement Learning with LLMs},
  author={Kimi Team},
  journal={arXiv preprint arXiv:2501.12599},
  year={2025}
}`,
  },
];

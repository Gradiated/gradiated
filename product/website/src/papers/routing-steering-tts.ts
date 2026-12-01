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
      "Train a small backbone (`qwen/qwen3-0.6b`) to predict each candidate model's per-candidate temperature-calibrated success probability $\\hat{p}_m(x)$, then select the cost-aware utility optimum $$m^*(x) = \\arg\\max_{m} \\left(\\hat{p}_m(x) - \\lambda\\, c_m\\right)$$ on a held-out calibration split (sweeping $\\lambda$ to maximize savings within `max_quality_drop`, or falling back to a calibrated threshold when `pricing` is omitted).",
    whyGrad:
      "`RouterRecipe` is a first-class managed recipe in `grad`: `runs.plan()` surfaces `router_summary` data-coverage warnings before training, the trainer fits per-candidate temperatures and a cost-aware utility policy (`argmax_m (p_m - λ c_m)`), reports `selection_eval_loss` vs. `heldout_eval_loss`, `candidate_breakdown`, `baselines`, `pareto_curve`, and `truncation_stats` in `run.eval_report`, and exports a `router_bundle` ready for the zero-dependency `RouterPolicy` helper in Python and TypeScript.",
    whenToUse:
      "Use RouteLLM (`RouterRecipe`) when production traffic mixes simple and hard prompts and you want to cut frontier model API spend by 2× to 3.5× while holding a statistical quality SLA. If every request already needs a small specialist model, fine-tuning a single 4B/8B model is simpler.",
    relatedPapers: [
      {
        slug: "llmlingua-2",
        note: "Cuts inference cost by shrinking prompt tokens rather than routing easy queries to a smaller model.",
      },
      {
        slug: "armorm",
        note: "Uses a learned prompt-level gating network over reward attributes instead of routing between candidate LLMs.",
      },
      {
        slug: "sayself",
        note: "Trains a model to emit calibrated confidence scores that can also trigger escalation to a stronger model.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Managed `RouterRecipe` trains, calibrates per-candidate temperatures and cost-aware utility $\\lambda$, validates held-out Pareto savings and baselines, and serves directly through zero-dependency `RouterPolicy`.",
    },
    computeTier: "1× GPU · Managed CLI",
    oneClick: null,
    walkthrough: [
      {
        title: "Push scored multi-model traces and check plan.router_summary",
        explanation:
          "Convert pairwise Chatbot Arena battles into grad records carrying per-model scores, split by `session_id` (`splits.BySession(0.15)`), and run `client.runs.plan()` to inspect `plan.router_summary` candidate coverage and class balance before paying for GPU time.",
        gradCall:
          'plan = client.runs.plan(dataset=dataset, name="routellm-arena", recipe=recipe); print(plan.router_summary)',
      },
      {
        title: "Train and calibrate cost-aware RouterRecipe on qwen/qwen3-0.6b",
        explanation:
          "Specify candidate models, per-request `pricing`, and `max_quality_drop=0.02` — `grad` fits per-candidate temperatures and sweeps the utility multiplier $\\lambda$ in $\\arg\\max_m (\\hat{p}_m - \\lambda c_m)$ to maximize savings within your quality SLA.",
        gradCall:
          'RouterRecipe(model="qwen/qwen3-0.6b", models=["qwen/qwen3-8b", "qwen/qwen3-32b"], rubric="win", max_quality_drop=0.02, pricing=...)',
      },
      {
        title: "Audit eval_report diagnostics and load zero-dep RouterPolicy",
        explanation:
          "Inspect `run.eval_report` (`pareto_summary`, `pareto_curve`, `candidate_breakdown`, `baselines`, `truncation_stats`), download the `router_bundle`, and run deterministic routing decisions in Python or TypeScript via `RouterPolicy.from_config()`.",
        gradCall:
          'policy = RouterPolicy.from_config("./routellm-arena"); choice = policy.route(logits)',
      },
    ],
    gotchas: [
      "Inspect `eval_report.baselines` and the upper bound of `pareto_summary.quality_drop_ci95` — not just the point estimate — to verify the learned router beats an always-strong or always-cheap baseline.",
      "If `routes_any_traffic` is false, no $\\lambda$ or threshold met your quality SLA; check `plan.router_summary` for sparse candidate coverage or loosen `max_quality_drop`.",
      "Recalibrate router policies whenever you swap either the weak or strong model version: even minor upgrades to the cheap model shift the Pareto frontier substantially.",
    ],
    linesOfCode: 21,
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
        sourceUrl:
          "https://huggingface.co/datasets/lmsys/chatbot_arena_conversations",
        sourceLabel: "Hugging Face",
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
    code: `from grad import Grad, RouterPolicy, splits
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

plan = client.runs.plan(dataset=dataset, name="routellm-arena", recipe=recipe)
print(plan.router_summary)
run = client.runs.create(
    dataset=dataset, name="routellm-arena", recipe=recipe, max_cost_usd=5.0
).wait()

print(run.eval_report.pareto_summary, run.eval_report.baselines)
run.download("./routellm-arena")
policy = RouterPolicy.from_config("./routellm-arena")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Push scored routing records (e.g. from train.py) and preview cost ($0)
python train.py

# 3. Or run directly from the CLI once chatbot-arena-router is pushed
grad train --dataset chatbot-arena-router --name routellm-arena --recipe router \\
  --model qwen/qwen3-0.6b --max-quality-drop 0.02 --dry-run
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
    benchmarkCharts: [
      {
        metric: "API Cost Reduction (at ≥95% Strong Quality)",
        context:
          "MT-Bench routing GPT-4 + Mixtral-8x7B (RouteLLM vs. all-strong)",
        unit: "×",
        baselineLabel: "All-Strong Model",
        baselineValue: 1,
        methodLabel: "RouteLLM (Matrix Factorization)",
        methodValue: 3.66,
        deltaLabel: "3.66× cheaper",
      },
      {
        metric: "GSM8K Cost Reduction (at ≥95% Strong Quality)",
        context: "Routing GPT-4 + Mixtral-8x7B (RouteLLM vs. all-strong)",
        unit: "×",
        baselineLabel: "All-Strong Model",
        baselineValue: 1,
        methodLabel: "RouteLLM",
        methodValue: 2.1,
        deltaLabel: "2.1× cheaper",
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
      "Fine-tune with `SFTRecipe` on 1,000 hard, diverse reasoning traces (`simplescaling/s1K-1.1`) with `thinking='on'`, then intercept premature `</think>` stops at test time and inject `'Wait'` via a `SamplingClient` continuation loop to force self-verification.",
    whyGrad:
      "Managed `SFTRecipe` trains on all 1,000 `s1K-1.1` traces in ~12 minutes on 1× H100, and `client.trainers.open_sampler(model=run.artifact)` runs deterministic Wait-token budget forcing with `stop=['</think>']` directly against your trained artifact.",
    whenToUse:
      "Use s1-style curated SFT + test-time budget forcing when you have fewer than 2,000 verified, difficult reasoning traces and want strong test-time scaling without standing up an RL pipeline. When you have a scalable automated verifier and want to exceed the teacher's ceiling, follow s1 SFT with GRPO or DAPO.",
    relatedPapers: [
      {
        slug: "kimi-k1-5",
        note: "Uses RL with length rewards to adapt thinking length automatically rather than manually injecting 'Wait' tokens at inference.",
      },
      {
        slug: "genrm",
        note: "Scales test-time compute in the verifier via majority voting rather than extending the solver's thinking chain.",
      },
      {
        slug: "grpo",
        note: "Discovers long chain-of-thought behaviors via verifiable RL instead of supervised distillation on 1,000 curated traces.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Format `s1K-1.1`'s question, thinking trajectory, and solution into `<think>`-wrapped messages, run managed `SFTRecipe` on 1× H100, then apply Wait-token budget forcing via `SamplingClient`.",
    },
    computeTier: "1× GPU · Managed CLI",
    oneClick: null,
    walkthrough: [
      {
        title: "Format the 1,000 s1K-1.1 traces into <think> conversations",
        explanation:
          "Map simplescaling/s1K-1.1's question, gemini_thinking_trajectory, and solution columns into chat messages with <think>...</think> assistant turns and push them into a versioned grad dataset. Formatting reasoning traces into `<think>...</think>` blocks aligns directly with Qwen3's native thinking template.",
        gradCall: 'client.datasets.push("s1k-1-1", formatted_records)',
      },
      {
        title: "Train 5 epochs of managed LoRA SFT with thinking='on'",
        explanation:
          "SFTRecipe preserves <think> chains in Qwen3's chat template and selects the best held-out checkpoint automatically. Setting `thinking='on'` preserves reasoning tokens inside the loss mask instead of stripping them out.",
        gradCall:
          'SFTRecipe(model="qwen/qwen3-8b", epochs=5, thinking="on", adapter=adapters.LoRA(rank=32, merge_on_export=True))',
      },
      {
        title: "Apply Wait-token budget forcing with SamplingClient",
        explanation:
          "Open a sample-only session on run.artifact, stop on </think>, append 'Wait, let me double-check each step.', and continue decoding. Stopping on `</think>` and injecting `'Wait'` lets you dial accuracy vs. latency per request with zero retraining.",
        gradCall:
          'sampler.sample(tokens, max_tokens=1024, temperature=0.0, stop=["</think>"])',
      },
    ],
    gotchas: [
      "Cap forced Wait extensions at 2–4; beyond 6 forced waits, models start second-guessing correct derivations.",
      "Quality and difficulty diversity of the 1,000 traces matter far more than scaling to 100k noisy examples.",
      "Set a hard maximum token ceiling on budget-forced generations so a model trapped in a verification loop cannot burn unbounded inference tokens on an unsolvable prompt.",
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
        sourceUrl: "https://huggingface.co/datasets/simplescaling/s1K-1.1",
        sourceLabel: "Hugging Face",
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
    code: `from datasets import load_dataset
from grad import Grad, adapters
from grad.recipes import SFTRecipe

client = Grad()
rows = load_dataset("simplescaling/s1K-1.1", split="train")
records = [
    {
        "messages": [
            {"role": "user", "content": r["question"]},
            {
                "role": "assistant",
                "content": f"<think>\\n{r['gemini_thinking_trajectory']}\\n</think>\\n{r['solution']}",
            },
        ]
    }
    for r in rows
    if r.get("question") and r.get("gemini_thinking_trajectory") and r.get("solution")
]
dataset = client.datasets.push("s1k-1-1", records)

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

# 2. Format s1K-1.1 into <think>-wrapped messages, train 5-epoch SFT, and run Wait-token sampling
python train.py

# 3. Evaluate on MATH-500 against the base model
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
    benchmarkCharts: [
      {
        metric: "AIME 2024 pass@1",
        context:
          "s1-32B (1,000 curated traces + budget forcing vs. Qwen2.5-32B-Instruct)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Qwen2.5-32B-Instruct",
        baselineValue: 26.7,
        methodLabel: "s1-32B (budget forcing)",
        methodValue: 56.7,
        deltaLabel: "+30.0 pts",
      },
      {
        metric: "MATH-500 pass@1",
        context: "s1-32B (budget forcing vs. Qwen2.5-32B-Instruct)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Qwen2.5-32B-Instruct",
        baselineValue: 84,
        methodLabel: "s1-32B (budget forcing)",
        methodValue: 93,
        deltaLabel: "+9.0 pts",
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
      "The full EAGLE-3 paper attaches a custom 1-layer multi-depth fusion head onto frozen target hidden states — a specialized architecture not yet shipped as a built-in `grad` adapter. In `grad` today, you can apply EAGLE-3's core training-time top-$k$ logit distillation insight directly to train a matched-tokenizer `qwen/qwen3-0.6b` speculative draft model for `qwen/qwen3-14b` via `DistillRecipe`.",
    whyGrad:
      "`DistillRecipe(model='qwen/qwen3-0.6b', teacher='qwen/qwen3-14b', rollout=OnPolicy(), loss=losses.TopKKLDistill(top_k=32))` trains a domain-aligned, matched-tokenizer speculative draft LoRA on one GPU that drops straight into vLLM's `--speculative-model` flag.",
    whenToUse:
      "Use speculative draft distillation when latency-sensitive serving workloads (code completion, chat streaming) are memory-bandwidth-bound and you want 2× to 6× lossless token speedup without changing output quality. If serving is already compute-bound at huge batch sizes, speculative decoding yields smaller gains.",
    relatedPapers: [
      {
        slug: "medusa",
        note: "Attaches extra decoding heads directly to the target backbone instead of running a separate speculative draft model.",
      },
      {
        slug: "gkd",
        note: "General-purpose on-policy distillation for standalone students rather than maximizing target token acceptance rate.",
      },
      {
        slug: "distillm",
        note: "Speeds up on-policy distillation via replay buffers when training general student models.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Custom multi-layer hidden-state fusion heads require a custom PyTorch trainer outside `grad` v0; `DistillRecipe` trains a same-tokenizer 0.6B speculative draft model natively.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Pick a matched-tokenizer tiny draft model",
        explanation:
          "qwen/qwen3-0.6b (8 GB) shares the exact Qwen3 tokenizer with qwen/qwen3-14b (56 GB), fitting both student and teacher on one 80 GB GPU. Matching the exact target tokenizer (`qwen/qwen3-0.6b` -> `qwen/qwen3-14b`) is required for lossless speculative verification.",
        gradCall:
          'DistillRecipe(model="qwen/qwen3-0.6b", teacher="qwen/qwen3-14b")',
      },
      {
        title: "Train on-policy with TopKKLDistill(top_k=32)",
        explanation:
          "On-policy student rollouts scored by the target model align the draft distribution directly to the target's top-32 logits, boosting draft token acceptance. Distilling on the target's top-32 logits on-policy focuses draft capacity on the exact tokens the verifier actually accepts.",
        gradCall:
          "rollout=OnPolicy(max_new_tokens=256), loss=losses.TopKKLDistill(top_k=32)",
      },
      {
        title: "Download merged draft weights for vLLM / SGLang",
        explanation:
          "Export merged_safetensors so your serving engine loads the specialized draft model with zero adapter overhead. Exporting merged safetensors eliminates LoRA dispatch latency on the tiny draft model inside vLLM or SGLang.",
        gradCall: 'run.download("./qwen3-06b-spec-draft")',
      },
    ],
    gotchas: [
      "Train the draft model on your production traffic prompts rather than generic web text — matching target output phrasing boosts accepted tokens per step by +0.8–1.5.",
      "For exact EAGLE-3 1-layer multi-depth hidden-state fusion (layers 2/18/34), use the upstream SafeAILab/EAGLE trainer with self-generated target rollouts.",
      "Measure mean accepted draft length $\\tau$ on real production prompts before rolling out: if $\\tau < 2.2$, the draft forward pass overhead can erase latency gains at medium concurrency.",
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
        sourceUrl: "https://huggingface.co/datasets/HuggingFaceH4/no_robots",
        sourceLabel: "Hugging Face",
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
    benchmarkCharts: [
      {
        metric: "Lossless Decoding Speedup (MT-Bench)",
        context: "LLaMA-3.1-Instruct 8B (EAGLE-3 vs. vanilla autoregressive)",
        unit: "×",
        baselineLabel: "Autoregressive Decoding",
        baselineValue: 1,
        methodLabel: "EAGLE-3",
        methodValue: 5.2,
        deltaLabel: "5.2× speedup",
      },
      {
        metric: "Speedup over EAGLE-2",
        context: "HumanEval code generation on LLaMA-3.1-8B",
        unit: "×",
        baselineLabel: "EAGLE-2",
        baselineValue: 3.8,
        methodLabel: "EAGLE-3",
        methodValue: 5.6,
        deltaLabel: "+1.47× over EAGLE-2",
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
      "Freeze the backbone (Medusa-1) and attach $K$ parallel heads predicting future tokens $y_{t+k+1}$ with exponentially decayed cross-entropy weights: $$\\mathcal{L}_{\\text{Medusa-1}} = \\sum_{k=1}^{K} \\lambda_k \\,\\mathcal{L}_{\\text{CE}}^{(k)}, \\quad \\lambda_k = 0.8^k$$ trained on self-distilled completions from the exact target model so acceptance stays high.",
    whyGrad:
      "Custom multi-horizon vocabulary heads (`grad.heads`) are deferred past `grad` v0, so Medusa-1 head fitting runs in PyTorch over frozen base weights — while `grad`'s decoupled `SamplingClient` generates the exact self-distilled target corpus and versioned `Dataset` needed to maximize Medusa acceptance.",
    whenToUse:
      "Use Medusa-style multi-head decoding when you want lossless 2×+ inference speedup on a single served model without deploying or scheduling a separate draft model. When maximum speedup (>4×) justifies a dedicated draft layer or tiny draft checkpoint, prefer EAGLE-3.",
    relatedPapers: [
      {
        slug: "eagle-3",
        note: "Fuses multi-layer target hidden states into an autoregressive draft head for 1.4× to 2× higher speedup than Medusa.",
      },
      {
        slug: "gkd",
        note: "Trains a full standalone smaller student rather than parallel speculative heads attached to the target.",
      },
      {
        slug: "cartridges",
        note: "Accelerates prefill and KV cache memory rather than autoregressive decode tokens per second.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference: `grad` generates the exact self-distilled target rollouts via `SamplingClient`; custom multi-horizon LM heads train in standalone PyTorch.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Open a decoupled SamplingClient on the target model",
        explanation:
          "client.trainers.open_sampler('qwen/qwen3-8b') allocates zero optimizer or gradient memory and samples exact target completions. Opening a sample-only session lets you generate a large target-aligned corpus without paying trainer memory overhead.",
        gradCall:
          'client.trainers.open_sampler("qwen/qwen3-8b", name="medusa-self-distill", max_cost_usd=3.0)',
      },
      {
        title: "Generate self-distilled completions on domain prompts",
        explanation:
          "Training Medusa heads on the target model's own outputs (rather than raw human text) boosts token acceptance rate by 20%–30%. Training on the target checkpoint's own outputs keeps head predictions aligned with exact target token probabilities.",
        gradCall:
          "sampler.sample(batch_chats, max_tokens=512, temperature=0.7).result()",
      },
      {
        title: "Persist the versioned Dataset for Medusa-1 head training",
        explanation:
          "Push the verified prompt+completion trajectories into grad so your downstream PyTorch Medusa-1 script trains shifted t+2..t+4 heads reproducibly. Versioning the self-distilled dataset in `grad` keeps downstream PyTorch Medusa-1 head training reproducible.",
        gradCall:
          'client.datasets.push("qwen3-8b-medusa-selfdistill", records)',
      },
    ],
    gotchas: [
      "Always self-distill training replies from the exact target checkpoint — off-distribution text severely lowers tree-attention acceptance.",
      "Double-check the shift offset in your PyTorch head loop: the native LM head predicts $t+1$, so Medusa head $k_1$ predicts $t+2$ (`shift=2`).",
      "Verify that self-distilled prompts match your deployment temperature and system prompt: Medusa heads trained only on greedy outputs lose acceptance rate sharply under $T=0.7$ sampling.",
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
        sourceUrl: "https://huggingface.co/datasets/HuggingFaceH4/no_robots",
        sourceLabel: "Hugging Face",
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
    benchmarkCharts: [
      {
        metric: "Lossless Decoding Speedup",
        context: "Vicuna-7B on MT-Bench (Medusa-1 vs. autoregressive)",
        unit: "×",
        baselineLabel: "Autoregressive Decoding",
        baselineValue: 1,
        methodLabel: "Medusa-1 (K=3 heads)",
        methodValue: 2.2,
        deltaLabel: "2.2× speedup",
      },
      {
        metric: "Medusa-2 Joint Training Speedup",
        context: "Vicuna-7B on MT-Bench (Medusa-2 vs. autoregressive)",
        unit: "×",
        baselineLabel: "Autoregressive Decoding",
        baselineValue: 1,
        methodLabel: "Medusa-2",
        methodValue: 2.8,
        deltaLabel: "2.8× speedup",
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
      "Exact RepE injects mean-difference activation vectors $h_\\ell \\leftarrow h_\\ell + \\alpha\\, v_\\ell$ into middle residual layers via PyTorch forward hooks (not exposed in `grad` v0). In `grad` today, you can achieve the same lightweight behavioral steering with zero preference labels by using `PromptDistiller` to bake a concise honesty directive into a rank-8 LoRA, then verifying truthfulness lift on the built-in `truthfulqa_mc1` benchmark.",
    whyGrad:
      "`PromptDistiller(trainer, system_prompt=..., teacher_weights='base')` + `client.datasets.from_benchmark('truthfulqa_mc1')` + `SamplingClient.policy()` lets you steer and quantitatively audit truthfulness on one GPU in minutes.",
    whenToUse:
      "Use Representation Engineering (or lightweight prompt-baked steering adapters) when you want a low-risk, reversible behavioral shift (honesty, refusal calibration, tone) without curating a full preference dataset. For complex multi-step capabilities or hard safety guarantees, use DPO, Safe RLHF, or unlearning (`rmu` / `npo`).",
    relatedPapers: [
      {
        slug: "loreft",
        note: "Trains low-rank linear subspace interventions with gradient descent instead of unsupervised PCA steering vectors.",
      },
      {
        slug: "rmu",
        note: "Permanently perturbs middle-layer activations on forget corpora to erase hazardous knowledge rather than steering tone.",
      },
      {
        slug: "dpo",
        note: "Aligns behavior via supervised preference pairs across all layers rather than a narrow behavioral steering direction.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Research reference for activation-hook steering; `PromptDistiller` + rank-8 LoRA delivers zero-label behavioral steering natively in `grad` today.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Import the built-in TruthfulQA MC1 benchmark",
        explanation:
          "grad ships truthfulqa_mc1 at a pinned revision with automatic answer checking for clean before/after evaluation. Pinning `truthfulqa_mc1` gives an apples-to-apples truthfulness baseline before any adapter weights change.",
        gradCall:
          'eval_ds = client.datasets.from_benchmark("truthfulqa_mc1", limit=200)',
      },
      {
        title: "Bake a behavioral honesty directive into a rank-8 LoRA",
        explanation:
          "PromptDistiller uses the base model itself (teacher_weights='base') conditioned on the honesty prompt to steer the student on-policy with zero extra GPU memory. `PromptDistiller` transfers an honesty system directive into a small rank-8 LoRA using the base model's own weights.",
        gradCall:
          'PromptDistiller(trainer, system_prompt=HONESTY_DIRECTIVE, teacher_weights="base", mode="reverse_kl")',
      },
      {
        title: "Evaluate steered vs. base weights via SamplingClient.policy()",
        explanation:
          "Export the rank-8 steering adapter and compare it against qwen/qwen3-8b directly using client.evals.create(...). Evaluating base vs. steered checkpoints side by side confirms truthfulness improves without hurting fluency.",
        gradCall:
          'client.evals.create(name="repe-honesty-check", models=["qwen/qwen3-8b", artifact.ref], dataset=eval_ds, baseline="qwen/qwen3-8b").wait()',
      },
    ],
    gotchas: [
      "Keep the steering LoRA rank small (rank=8) and stop after ~30–50 steps so general fluency stays untouched.",
      "If you need literal zero-gradient residual-stream vector addition ($h_\\ell + \\alpha\\, v_\\ell$), attach PyTorch forward hooks to middle layers (40%–60% depth) on a local Hugging Face checkout.",
      "Always pair truthfulness or safety steering checks with a general capability eval (MMLU or GSM8K): over-scaling the steering coefficient $\\alpha$ or running too many distillation steps degrades instruction following.",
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
        sourceUrl: "https://huggingface.co/datasets/truthfulqa/truthful_qa",
        sourceLabel: "Hugging Face",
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
    benchmarkCharts: [
      {
        metric: "TruthfulQA MC1 Accuracy",
        context: "LLaMA-2-Chat-13B (RepE honesty steering vs. unsteered base)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "LLaMA-2-Chat-13B Base",
        baselineValue: 35.6,
        methodLabel: "RepE Steering (+honesty)",
        methodValue: 50.8,
        deltaLabel: "+15.2 pts",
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
      "Compute Kimi's group-relative length penalty inside a `GroupScorer` using normalized length $\\lambda_i = 0.5 - \\frac{|y_i| - L_{\\min}}{L_{\\max} - L_{\\min}}$ (rewarding the shortest correct proofs highest while softly penalizing verbose failures), shape advantages with `advantages.GroupMean()` + `KL(trainer, coef=0.01)`, and step with built-in `losses.CISPO()`.",
    whyGrad:
      "`grad`'s `GroupScorer`, `advantages.GroupMean()`, `KL` reference shaping, and built-in `losses.CISPO(clip_low=0.2, clip_high=0.2)` compose in 37 lines — while `trainer.log_metrics()` streams length and reward curves straight to `grad runs watch`.",
    whenToUse:
      "Use Kimi k1.5's group-relative length reward when RL-trained reasoning models solve problems accurately but waste thousands of tokens on redundant verification loops. Apply it as a second stage or ramped term after raw accuracy climbs, not from step 0.",
    relatedPapers: [
      {
        slug: "dr-grpo",
        note: "Removes GRPO's implicit length bias mathematically without adding an explicit reward bonus for shorter chains.",
      },
      {
        slug: "s1",
        note: "Controls thinking length at inference time with 'Wait' budget forcing instead of RL length regularization.",
      },
      {
        slug: "cispo",
        note: "Supplies the stop-gradient clipped policy-gradient loss that pairs cleanly with length-penalized RL.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "`GroupScorer` + `grad.with_advantages(GroupMean, kl=KL(...))` + built-in `losses.CISPO()` implement Kimi k1.5's length-penalized RL cleanly on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Implement Kimi's group-relative length reward as a GroupScorer",
        explanation:
          "Compare each rollout's token length against $\\min/\\max$ length in the same prompt group so concise correct answers earn up to $1 + 0.5\\,\\text{coef}$. Normalizing token length within each prompt group keeps easy short questions and hard multi-page proofs on the same scale.",
        gradCall:
          'GroupScorer(kimi_length_group_scorer, name="kimi_len_reward")',
      },
      {
        title: "Roll out with an Environment and shape advantages with KL",
        explanation:
          "Use env.rollout_groups(trainer, group_size=8) and grad.with_advantages(groups, advantages.GroupMean(), kl=KL(trainer, coef=0.01)). Combining group-mean advantages with a light KL anchor keeps formatting stable while response length shrinks.",
        gradCall:
          'grad.with_advantages(groups, advantages.GroupMean(), kl=KL(trainer, coef=0.01, weights="base"))',
      },
      {
        title: "Update with built-in losses.CISPO and log token-length metrics",
        explanation:
          "CISPO clips importance ratios without zeroing gradients on off-policy rollouts; track mean_reward and mean_chars live via trainer.log_metrics(). Tracking `mean_chars` next to `mean_reward` in `grad runs watch` reveals immediately if length compression starts costing accuracy.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.CISPO(clip_low=0.2, clip_high=0.2))",
      },
    ],
    gotchas: [
      "Ramp the length penalty coefficient gradually from 0.0 → 0.5 after 20–50 warm-up steps so you do not suppress early long-CoT exploration.",
      "Always sample with temperature=1.0 and top_p=1.0 so importance ratios in losses.CISPO() stay mathematically exact.",
      "Never reward shorter *incorrect* answers: Kimi's length bonus applies strictly to correct rollouts (and penalizes verbose wrong ones) so the model never learns to output empty or hasty guesses.",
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
        sourceUrl:
          "https://huggingface.co/datasets/BytedTsinghua-SIA/DAPO-Math-17k",
        sourceLabel: "Hugging Face",
        examples: "17,000 verifiable math prompts",
      },
      {
        id: "benchmark://math500",
        label: "MATH-500 (built-in eval)",
        source: "grad built-in benchmark (pinned)",
        sourceUrl: "https://huggingface.co/datasets/HuggingFaceH4/MATH-500",
        sourceLabel: "Hugging Face",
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
grad runs watch kimi-k1-5-math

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
    benchmarkCharts: [
      {
        metric: "MATH-500 pass@1",
        context: "Kimi k1.5 short-CoT distilled/length-penalized vs. GPT-4o",
        unit: "%",
        maxValue: 100,
        baselineLabel: "GPT-4o (baseline)",
        baselineValue: 74.6,
        methodLabel: "Kimi k1.5 (short-CoT)",
        methodValue: 94.6,
        deltaLabel: "+20.0 pts",
      },
      {
        metric: "Response Length Reduction (Lower is better)",
        context: "Long-to-short CoT length regularization at matched accuracy",
        unit: "%",
        higherIsBetter: false,
        maxValue: 100,
        baselineLabel: "Unpenalized Long-CoT",
        baselineValue: 100,
        methodLabel: "Length-Rewarded CoT",
        methodValue: 58,
        deltaLabel: "−42% tokens",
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

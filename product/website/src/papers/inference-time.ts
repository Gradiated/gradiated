import type { PaperGuide } from "./types";

export const inferenceTimePapers: PaperGuide[] = [
  {
    slug: "s1",
    shortTitle: "s1",
    title: "s1: Simple Test-Time Scaling (Budget Forcing)",
    authors: "Muennighoff et al. (Stanford / UW)",
    year: 2025,
    arxivId: "2501.19393",
    arxivUrl: "https://arxiv.org/abs/2501.19393",
    category: "Inference-time reasoning",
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
        slug: "dapo",
        note: "Uses a length-aware reward to shape long reasoning traces during RL training.",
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
];

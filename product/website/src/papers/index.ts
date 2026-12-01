import type { PaperGuide } from "./types";

export type {
  ManagedRecipeKind,
  PaperCategory,
  PaperComputeTier,
  PaperDatasetOption,
  PaperGuide,
  PaperMetricRow,
  PaperModelOption,
  PaperOneClickConfig,
  PaperSmoothness,
  PaperWalkthroughStep,
} from "./types";
export { paperCategories } from "./types";

/* Representative stub catalogue covering all three reproduction tiers so this
   UI & Console branch builds and tests independently before the coordinator
   merges the full 50-paper catalogue from Group A & Group B. */
export const papers: PaperGuide[] = [
  {
    slug: "direct-preference-optimization",
    shortTitle: "Direct Preference Optimization (DPO)",
    title:
      "Direct Preference Optimization: Your Language Model is Secretly a Reward Model",
    authors: "Rafailov, Sharma, Mitchell, Ermon, Manning & Finn",
    year: 2023,
    arxivId: "2305.18290",
    arxivUrl: "https://arxiv.org/abs/2305.18290",
    category: "Preference Alignment",
    oneLiner:
      "Replace the reward model and PPO loop in RLHF with a single closed-form binary cross-entropy loss over chosen and rejected completions.",
    story:
      "Classical RLHF required fitting a separate reward model, keeping four model copies in memory during PPO, and fighting KL collapse. DPO showed that the optimal KL-constrained policy induces a closed-form reparameterization of the reward in terms of the policy and reference log-probabilities, collapsing the entire alignment stage into stable supervised preference optimization.",
    insight:
      "Because r(x, y) = β log(π_θ(y|x) / π_ref(y|x)) + β log Z(x), the partition function cancels inside the Bradley–Terry preference model, turning RLHF into a single differentiable objective over (prompt, chosen, rejected) triples.",
    whyGrad:
      "grad ships DPORecipe as a first-class managed recipe with calibrated learning rates, automatic reference-adapter logprob caching on a single GPU, and held-out preference accuracy and reward-margin reporting.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Maps 1:1 to DPORecipe with zero boilerplate; reference logprobs share the base weights via LoRA toggling so 8B models train comfortably on 1× H100.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      gpuLabel: "1× H100 80GB",
      minGpuMemoryGb: 40,
      hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
      hfSplit: "train_prefs",
      datasetName: "ultrafeedback-dpo",
      runName: "dpo-qwen3-8b",
      maxCostUsd: 18,
      estMinutes: 28,
      estUsd: 11.4,
      cliCommand:
        "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --name ultrafeedback-dpo && grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --max-cost-usd 18 --wait",
      recipeNote:
        'Uses calibrated LoRA defaults (lr="auto", beta=0.1) and holds out 5% of pairs for preference accuracy and reward margin.',
    },
    walkthrough: [
      {
        title: "Import binarized preference pairs",
        explanation:
          "Pull public (prompt, chosen, rejected) trajectories directly from Hugging Face into a versioned grad dataset with schema validation.",
        gradCall:
          'dataset = client.datasets.from_hf("HuggingFaceH4/ultrafeedback_binarized", split="train_prefs", name="ultrafeedback-dpo")',
      },
      {
        title: "Configure DPORecipe with calibrated defaults",
        explanation:
          "Select the base model and β regularization strength. Reference log-probabilities are computed by disabling the LoRA adapter rather than hosting a second full model.",
        gradCall: 'recipe = DPORecipe(model="qwen/qwen3-8b", beta=0.1)',
      },
      {
        title: "Dry-run plan and launch under a spend cap",
        explanation:
          "Validate pair coverage, token counts, and estimated spend for $0 before provisioning the GPU, then train and wait for the held-out eval report.",
        gradCall:
          'run = client.runs.create(dataset=dataset, name="dpo-qwen3-8b", recipe=recipe, max_cost_usd=18).wait()',
      },
    ],
    gotchas: [
      "DPO overfits quickly past 1–2 epochs on small preference sets; watch the held-out reward margin and preference accuracy in eval_report.",
      "If chosen and rejected completions share long identical prefixes, verify token-level masking with `grad render` before launching.",
      "Always start from an instruction-tuned or SFT checkpoint rather than a raw pretrained base model.",
    ],
    linesOfCode: 16,
    typicalBaselineLoc: "450–900 LoC",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "Qwen3 8B",
        compute: "1× H100 80GB",
        duration: "~28 min",
        estCost: "~$11.40",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "Qwen3 4B",
        compute: "1× H100 80GB",
        duration: "~15 min",
        estCost: "~$5.80",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-32b",
        label: "Qwen3 32B",
        compute: "4× H100 80GB",
        duration: "~55 min",
        estCost: "~$48.00",
        singleGpu: false,
      },
    ],
    datasets: [
      {
        id: "ultrafeedback",
        label: "UltraFeedback Binarized",
        source: "HuggingFaceH4/ultrafeedback_binarized",
        examples: "61,135 pairs",
      },
    ],
    primitives: [
      { label: "DPORecipe", href: "/docs/training/recipes/dpo/" },
      { label: "Trajectories", href: "/docs/training/trajectories/" },
      { label: "Evaluations", href: "/docs/training/evaluations/" },
    ],
    codeLabel: "dpo_train.py",
    codeLanguage: "python",
    code: `from grad import Grad
from grad.recipes import DPORecipe

client = Grad()

dataset = client.datasets.from_hf(
    "HuggingFaceH4/ultrafeedback_binarized",
    split="train_prefs",
    name="ultrafeedback-dpo",
)

recipe = DPORecipe(model="qwen/qwen3-8b", beta=0.1)

print(client.runs.plan(dataset=dataset, name="dpo-qwen3-8b", recipe=recipe))

run = client.runs.create(
    dataset=dataset,
    name="dpo-qwen3-8b",
    recipe=recipe,
    max_cost_usd=18,
).wait()
run.download("./dpo-qwen3-8b")`,
    cliQuickstart:
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --name ultrafeedback-dpo && grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --max-cost-usd 18 --wait",
    dryRunOutput: `Run plan: dpo-qwen3-8b (recipe=dpo, model=qwen/qwen3-8b)
  dataset:       ultrafeedback-dpo@v1 (61,135 preference pairs)
  resolved lr:   5.0e-6 (calibrated auto), beta: 0.1, lora_rank: 32
  est. tokens:   5.7M train tokens (1 epoch)
  est. duration: ~28 min on 1× H100 80GB
  est. cost:     $11.40 (cap: $18.00)
  warnings:      none`,
    benchmarks: [
      {
        benchmark: "MT-Bench / AlpacaEval win rate",
        paperReported: "61.4% win rate vs. PPO on Pythia-2.8B / Llama-7B",
        templateSetup:
          "Held-out UltraFeedback preference accuracy on Qwen3-8B (1× H100)",
      },
      {
        benchmark: "Reward margin (chosen − rejected)",
        paperReported: "Monotonic positive margin without reward hacking",
        templateSetup: "Logged per eval step in eval_report.reward_margin",
      },
    ],
    bibtex: `@inproceedings{rafailov2023direct,
  title     = {Direct Preference Optimization: Your Language Model is Secretly a Reward Model},
  author    = {Rafael Rafailov and Archit Sharma and Eric Mitchell and Stefano Ermon and Christopher D. Manning and Chelsea Finn},
  booktitle = {NeurIPS},
  year      = {2023},
  eprint    = {2305.18290},
  archivePrefix = {arXiv}
}`,
  },
  {
    slug: "grpo-deepseekmath",
    shortTitle: "GRPO (DeepSeekMath)",
    title:
      "DeepSeekMath: Pushing the Limits of Mathematical Reasoning in Open Language Models",
    authors: "Shao, Wang, Zhu, Xu, Song, Zhang, Li, Wu & Guo",
    year: 2024,
    arxivId: "2402.03300",
    arxivUrl: "https://arxiv.org/abs/2402.03300",
    category: "RL & Reasoning",
    oneLiner:
      "Drop the critic network from PPO by normalizing verifiable rollout rewards across a group of G completions sampled for each prompt.",
    story:
      "Standard PPO for reasoning requires a value model as large as the policy, doubling GPU memory and destabilizing credit assignment on long chains of thought. DeepSeekMath introduced Group Relative Policy Optimization (GRPO), estimating the baseline directly from the mean and standard deviation of a group of sampled completions for the same math prompt.",
    insight:
      "For each prompt q, sample G completions {o_1, …, o_G}, score each with a deterministic verifier r_i, and assign group-normalized advantage A_i = (r_i − mean(r)) / (std(r) + ε) inside a clipped surrogate + KL penalty.",
    whyGrad:
      "Because GRPO interleaves on-policy rollout sampling, deterministic verification, and clipped policy updates, it runs cleanly on grad's interactive Trainer primitive with a custom group-relative loss step.",
    smoothness: {
      rating: "Clean",
      verdict:
        "Needs a custom rollout-and-verify Python loop around Trainer.forward_backward() and sample(), fitting in ~45 lines on a single H100.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Sample G rollouts per prompt",
        explanation:
          "Generate a group of 8 completions per math prompt from the current policy weights.",
        gradCall:
          "rollouts = trainer.sample(prompts, n=8, max_tokens=1024, temperature=0.8)",
      },
      {
        title: "Verify answers and compute group advantages",
        explanation:
          "Score exact final answers against ground truth and z-score rewards within each prompt's group.",
        gradCall:
          "advantages = [(r - mean) / (std + 1e-6) for r in group_rewards]",
      },
      {
        title: "Apply clipped GRPO update with KL penalty",
        explanation:
          "Send token-level advantages and old logprobs to Trainer for one clipped policy-gradient step.",
        gradCall:
          'trainer.forward_backward(batch, loss="grpo", kl_coef=0.04); trainer.optim_step()',
      },
    ],
    gotchas: [
      "Zero-variance groups (all 8 rollouts right or all 8 wrong) contribute zero gradient; filter or resample prompts with mixed pass rates.",
      "Normalize sequence length carefully so long rambling completions do not dominate the per-token KL term.",
    ],
    linesOfCode: 44,
    typicalBaselineLoc: "900–1,800 LoC",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-4b",
        label: "Qwen3 4B",
        compute: "1× H100 80GB",
        duration: "~45 min",
        estCost: "~$18.00",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-8b",
        label: "Qwen3 8B",
        compute: "1× H100 80GB",
        duration: "~80 min",
        estCost: "~$34.00",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "gsm8k",
        label: "GSM8K",
        source: "openai/gsm8k",
        examples: "7,473 problems",
      },
    ],
    primitives: [
      { label: "Custom loops", href: "/docs/training/custom-loops/" },
      { label: "Rubrics", href: "/docs/training/rubrics/" },
      { label: "RL for agents", href: "/docs/training/recipes/rl-agents/" },
    ],
    codeLabel: "grpo_loop.py",
    codeLanguage: "python",
    code: `from grad import Grad
from grad.rubrics import exact_math_match

client = Grad()
dataset = client.datasets.from_benchmark("gsm8k")
trainer = client.trainers.create(model="qwen/qwen3-4b", lora_rank=32)

for batch_prompts in dataset.batches(size=16):
    rollouts = trainer.sample(batch_prompts, n=8, temperature=0.8, max_tokens=1024)
    scored = []
    for prompt, group in zip(batch_prompts, rollouts):
        rewards = [exact_math_match(o.text, prompt.answer) for o in group]
        mean = sum(rewards) / len(rewards)
        std = (sum((r - mean) ** 2 for r in rewards) / len(rewards)) ** 0.5
        if std < 1e-6:
            continue
        for o, r in zip(group, rewards):
            scored.append(o.with_advantage((r - mean) / (std + 1e-6)))
    if scored:
        trainer.forward_backward(scored, loss="grpo", kl_coef=0.04)
        trainer.optim_step()

artifact = trainer.save_artifact("grpo-gsm8k-qwen3-4b")`,
    cliQuickstart: "python grpo_loop.py",
    dryRunOutput: `Trainer session preview (custom loop: grpo_loop.py)
  model:       qwen/qwen3-4b (LoRA r=32)
  dataset:     gsm8k (7,473 problems, G=8 rollouts/prompt)
  hardware:    1× H100 80GB (interactive Trainer)
  note:        No managed one-click recipe; run locally or against your grad server.`,
    benchmarks: [
      {
        benchmark: "MATH (4-shot)",
        paperReported: "51.7% on DeepSeekMath-RL 7B (+4.9 over SFT)",
        templateSetup: "GSM8K pass@1 verifier loop on Qwen3-4B (1× H100)",
      },
      {
        benchmark: "GSM8K (zero-shot CoT)",
        paperReported: "88.2% on DeepSeekMath-RL 7B",
        templateSetup: "Exact numeric answer rubric over 1,319 test problems",
      },
    ],
    bibtex: `@article{shao2024deepseekmath,
  title   = {DeepSeekMath: Pushing the Limits of Mathematical Reasoning in Open Language Models},
  author  = {Zhihong Shao and Peiyi Wang and Qihao Zhu and Runxin Xu and Junxiao Song and Mingchuan Zhang and Y. K. Li and Y. Wu and Daya Guo},
  journal = {arXiv preprint arXiv:2402.03300},
  year    = {2024}
}`,
  },
  {
    slug: "constitutional-ai",
    shortTitle: "Constitutional AI (RLAIF)",
    title: "Constitutional AI: Harmlessness from AI Feedback",
    authors: "Bai, Kadavath, Kundu, Askell, Kernion, Jones, Chen et al.",
    year: 2022,
    arxivId: "2212.08073",
    arxivUrl: "https://arxiv.org/abs/2212.08073",
    category: "Preference Alignment",
    oneLiner:
      "Replace human preference labelers with critique-and-revision SFT followed by AI-labeled preference optimization guided by an explicit constitution.",
    story:
      "Constitutional AI demonstrated that explicit natural-language principles can replace large-scale human harmlessness labeling. First, a model critiques and revises its own drafts against constitutional rules and fine-tunes on the revisions (SL-CAI). Second, an AI judge labels pairs of candidate responses against the same rules to train a preference model and RL policy (RL-CAI).",
    insight:
      "Encoding behavioral norms as readable principles shifts alignment effort from opaque per-example human annotation to inspectable critique, revision, and AI preference generation.",
    whyGrad:
      "Multi-stage synthetic critique/revision generation plus downstream preference training combines Rubrics, dataset filtering, SFTRecipe, and DPORecipe/RewardModelRecipe in a two-stage pipeline.",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Documented as a two-stage research reference: stage 1 builds a critique-revised SFT dataset, stage 2 scores pairs with a Rubric judge before running DPO.",
    },
    computeTier: "Research reference",
    oneClick: null,
    walkthrough: [
      {
        title: "Define constitutional principles as a Rubric",
        explanation:
          "Express each safety or helpfulness principle as an explicit judge criterion so revision and preference scoring stay auditable.",
        gradCall: 'rubric = Rubric.from_yaml("./constitution.yaml")',
      },
      {
        title: "Generate critique-and-revision SFT trajectories",
        explanation:
          "Sample red-team prompts, critique drafts against the constitution, and push revised assistant turns into a versioned dataset.",
        gradCall:
          'sft_ds = client.datasets.push("cai-revisions", revised_records)',
      },
      {
        title: "Run SL-CAI (SFT) then RL-CAI (AI preference DPO)",
        explanation:
          "Chain SFTRecipe into DPORecipe using AI-scored preference pairs.",
        gradCall:
          'dpo = client.runs.create(dataset=ai_pairs, name="cai-dpo", recipe=DPORecipe(model=sft.artifact)).wait()',
      },
    ],
    gotchas: [
      "Over-aggressive constitutional critiques collapse helpfulness into blanket refusals; always evaluate helpfulness alongside harmlessness.",
      "Keep the constitution versioned alongside the dataset so preference shifts remain reproducible.",
    ],
    linesOfCode: 52,
    typicalBaselineLoc: "1,200+ LoC",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "Qwen3 8B",
        compute: "1× H100 80GB (two stages)",
        duration: "~60 min",
        estCost: "~$24.00",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hh-rlhf",
        label: "Anthropic HH-RLHF Red-Team Prompts",
        source: "Anthropic/hh-rlhf",
        examples: "42,537 prompts",
      },
    ],
    primitives: [
      { label: "Rubrics", href: "/docs/training/rubrics/" },
      { label: "SFTRecipe", href: "/docs/training/recipes/sft/" },
      { label: "DPORecipe", href: "/docs/training/recipes/dpo/" },
    ],
    codeLabel: "constitutional_pipeline.py",
    codeLanguage: "python",
    code: `from grad import Grad
from grad.recipes import DPORecipe, SFTRecipe

client = Grad()

# Stage 1 (SL-CAI): supervised fine-tuning on critique-and-revision pairs
sft_run = client.runs.create(
    dataset="cai-revisions",
    name="cai-stage1-sft",
    recipe=SFTRecipe(model="qwen/qwen3-8b"),
    max_cost_usd=12,
).wait()

# Stage 2 (RL-CAI): preference alignment on AI-labeled response pairs
dpo_run = client.runs.create(
    dataset="cai-ai-preferences",
    name="cai-stage2-dpo",
    recipe=DPORecipe(model=sft_run.artifact, beta=0.1),
    max_cost_usd=15,
).wait()
dpo_run.download("./cai-qwen3-8b")`,
    cliQuickstart: "python constitutional_pipeline.py",
    dryRunOutput: `Research reference pipeline: constitutional_pipeline.py
  stage 1: SFTRecipe on cai-revisions (qwen/qwen3-8b)
  stage 2: DPORecipe on cai-ai-preferences (chained from stage 1 artifact)
  note:    Requires generating critique/revision + AI-preference datasets first.`,
    benchmarks: [
      {
        benchmark: "Helpful vs. Harmless Elo",
        paperReported: "Pareto improvement over RLHF on 52B Claude prototype",
        templateSetup: "Two-stage rubric eval on Qwen3-8B (reference pipeline)",
      },
    ],
    bibtex: `@article{bai2022constitutional,
  title   = {Constitutional AI: Harmlessness from AI Feedback},
  author  = {Yuntao Bai and Saurav Kadavath and Sandipan Kundu and Amanda Askell and Jackson Kernion and Andy Jones and Anna Chen and Anna Goldie and Azalia Mirhoseini and Cameron McKinnon and others},
  journal = {arXiv preprint arXiv:2212.08073},
  year    = {2022}
}`,
  },
];

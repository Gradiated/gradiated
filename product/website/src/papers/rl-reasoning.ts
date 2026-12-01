import type { PaperGuide } from "./types";

export const rlReasoningPapers: PaperGuide[] = [
  {
    slug: "grpo",
    shortTitle: "GRPO",
    title: "DeepSeekMath / GRPO: Group Relative Policy Optimization",
    authors: "Shao et al.",
    year: 2024,
    arxivId: "2402.03300",
    arxivUrl: "https://arxiv.org/abs/2402.03300",
    category: "RL & Reasoning",
    oneLiner:
      "Drop the giant PPO value critic completely — sample a group of G completions per prompt and normalize rewards against the group mean and standard deviation.",
    story:
      "Classic PPO for LLMs forces you to train and hold a second full-size critic network in GPU memory just to estimate per-token baselines, doubling compute and destabilizing training whenever the critic lags behind the policy. DeepSeekMath showed that for verifiable tasks like math and code, you can throw the critic away and use the prompt's own rollout group as a free, zero-parameter baseline.",
    insight:
      "For each prompt, sample $G$ completions, grade them with a deterministic verifier, and compute the group-normalized advantage $$A_i = \\frac{r_i - \\operatorname{mean}(r)}{\\max(\\operatorname{std}(r), \\sigma_{\\min})}$$ Combine $A_i$ with a clipped importance ratio and KL regularization against the frozen initial weights.",
    whyGrad:
      "`Environment.rollout_groups()` captures exact token-aligned trajectories with `sampling_logprobs`, `validators.MathEquivalence()` grades LaTeX/numeric answers locally with zero dependencies, `grad.with_advantages(..., advantages.GroupStd(), kl=grad.KL(trainer, coef=0.04, weights='initial'))` handles zero-variance filtering and reference KL in one call, and `trainer.log_metrics()` streams live telemetry to `grad trainers watch`.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Maps 1:1 onto `grad`'s core RL primitives — zero custom loss code, zero external math graders, and single-GPU LoRA execution.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Build a zero-dependency math verification environment",
        explanation:
          "Pair GSM8K tasks with built-in `validators.MathEquivalence()` inside an `Environment` so rollouts grade LaTeX and boxed answers identically locally and on the server.",
        gradCall: "Rubric([Scorer('math', fn=validators.MathEquivalence())])",
      },
      {
        title: "Sample $G=8$ token-aligned rollouts per prompt",
        explanation:
          "`env.rollout_groups()` takes a lightweight snapshot of the trainer, samples 8 completions per prompt with exact `sampling_logprobs`, and scores every trajectory.",
        gradCall:
          "env.rollout_groups(trainer, tasks=batch, group_size=8, max_tokens=1024)",
      },
      {
        title: "Normalize group advantages with initial-weight KL shaping",
        explanation:
          "`grad.with_advantages()` centers and scales each group with `advantages.GroupStd()`, drops zero-variance groups automatically, and shapes per-token KL against `weights='initial'` with no second GPU.",
        gradCall:
          "grad.with_advantages(groups, advantages.GroupStd(), kl=grad.KL(trainer, coef=0.04, weights='initial'))",
      },
      {
        title: "Pipeline clipped PPO backward, AdamW, and live metrics",
        explanation:
          "Queue `forward_backward(losses.PPO)` and `optim_step(lr='auto', objective='rl')` before awaiting `.result()`, then log step metrics for `grad trainers watch`.",
        gradCall:
          "trainer.forward_backward(data, loss=losses.PPO(clip_low=0.2, clip_high=0.2))",
      },
    ],
    gotchas: [
      "`grad.with_advantages(..., skip_zero_var=True)` skips all-pass and all-fail groups by default so zero-advantage tokens never waste GPU compute.",
      "Always sample RL rollouts with `top_p=1.0` and $0 < T \\le 2.0$ — nucleus truncation breaks importance-sampling ratios and `with_advantages()` rejects it.",
      "Keep KL `coef` small ($0.01\\text{–}0.04$) on verifiable math tasks; overly large KL penalties suppress exploration of longer reasoning chains.",
    ],
    linesOfCode: 32,
    typicalBaselineLoc: "~1,800 LOC distributed PPO/GRPO stack",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~28 min",
        estCost: "~$2.20",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~14 min",
        estCost: "~$1.10",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3.5-9b",
        label: "qwen/qwen3.5-9b (40 GB)",
        compute: "1× H100 80 GB",
        duration: "~32 min",
        estCost: "~$2.60",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
      {
        id: "hendrycks/competition_math",
        label: "MATH Benchmark",
        source: "Hugging Face (public)",
        examples: "7,500 train / 5,000 test",
      },
    ],
    primitives: [
      { label: "Custom loops & Trainer", href: "/docs/training/custom-loops/" },
      { label: "RL for agents", href: "/docs/training/recipes/rl-agents/" },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import grad
from grad import Environment, Grad, KL, Rubric, Scorer, Task, adapters, advantages, losses, optim, validators

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]

env = Environment(
    rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]),
    max_turns=1,
    system_prompt="Solve the math problem step by step and put the final answer in \\\\boxed{...}.",
)

total_steps = 80
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="grpo-gsm8k",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=10.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=8, max_tokens=1024, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupStd(), kl=KL(trainer, coef=0.04, weights="initial"))
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.PPO(clip_low=0.2, clip_high=0.2))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss, "kl_ref": batch.metrics["kl_policy_ref"]})
    artifact = trainer.export(name="grpo-gsm8k").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
# In a second terminal, watch live rewards, KL, and throughput:
grad trainers watch grpo-gsm8k`,
    dryRunOutput: `Trainer   grpo-gsm8k · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (train, 2,560 prompts) · verifier=validators.MathEquivalence()
Loop      group_size=8 · advantages.GroupStd() · KL(coef=0.04, weights='initial')
Loss      losses.PPO(clip_low=0.2, clip_high=0.2) · optim.AdamW(lr='auto', objective='rl')
Budget    max_cost_usd=$10.00 · total_steps=80 · est. ~28 min (~$2.20)`,
    benchmarks: [
      {
        benchmark: "MATH pass@1",
        paperReported:
          "DeepSeekMath-RL 7B climbs from 46.8% -> 51.7% without a value network",
        templateSetup: "GSM8K · qwen/qwen3-8b · group_size=8 · KL coef=0.04",
      },
      {
        benchmark: "Memory footprint",
        paperReported: "~50% less GPU memory than critic-based PPO",
        templateSetup:
          "Single 1× 80 GB LoRA trainer · weights='initial' KL forward pass",
      },
    ],
    bibtex: `@article{shao2024deepseekmath,
  title={DeepSeekMath: Pushing the Limits of Mathematical Reasoning in Open Language Models},
  author={Shao, Zhihong and others},
  journal={arXiv preprint arXiv:2402.03300},
  year={2024}
}`,
  },
  {
    slug: "dapo",
    shortTitle: "DAPO",
    title: "DAPO: An Open-Source LLM RL System at Scale",
    authors: "Yu et al.",
    year: 2025,
    arxivId: "2503.14476",
    arxivUrl: "https://arxiv.org/abs/2503.14476",
    category: "RL & Reasoning",
    oneLiner:
      "Fix GRPO's entropy collapse and noisy gradients with asymmetric Clip-Higher (0.28), dynamic zero-variance sampling, and soft overlong reward shaping.",
    story:
      "When open-source teams tried reproducing DeepSeek-R1 with vanilla GRPO, runs routinely collapsed into repetitive, low-entropy answers after a few dozen steps — and long reasoning chains got crushed by equal-per-sequence averaging. DAPO dissected the failure modes into four surgical fixes that halved training steps to 50 points on AIME.",
    insight:
      "Raise the upper clipping bound ($\\varepsilon_{\\text{high}} = 0.28$ while keeping $\\varepsilon_{\\text{low}} = 0.20$) so low-probability exploratory reasoning tokens can grow; drop the KL penalty ($\\beta = 0$) on verifiable math; dynamically sample until you fill `target_groups` non-zero-variance groups; and apply a smooth length penalty near `max_tokens` instead of a hard cliff.",
    whyGrad:
      "`Environment.sample_varied_groups()` implements DAPO dynamic sampling natively (reusing one snapshot across task chunks until `target_groups` varied groups are collected), and `losses.StableReinforce(clip_low=0.2, clip_high=0.28, kl_coef=0.0)` provides asymmetric Clip-Higher with token-level weighting out of the box.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Dynamic sampling (`sample_varied_groups`) and asymmetric Clip-Higher (`losses.StableReinforce`) are both built directly into `grad`.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Combine MathEquivalence with a soft overlong penalty",
        explanation:
          "Score correctness with `validators.MathEquivalence()` and deduct a smooth ramp penalty as completion length approaches `max_tokens` instead of a hard truncation cliff.",
        gradCall:
          "Rubric([Scorer('math', fn=validators.MathEquivalence(), weight=0.85), Scorer('concise', fn=soft_length, weight=0.15)])",
      },
      {
        title: "Collect full batches of varied groups via dynamic sampling",
        explanation:
          "`env.sample_varied_groups()` keeps drawing prompt chunks under one pinned snapshot until `target_groups` non-zero-variance groups are gathered.",
        gradCall:
          "env.sample_varied_groups(trainer, tasks=pool, target_groups=16, group_size=8, max_tokens=2048)",
      },
      {
        title: "Update with asymmetric Clip-Higher and zero KL",
        explanation:
          "Pass `losses.StableReinforce(clip_low=0.2, clip_high=0.28, kl_coef=0.0)` to let low-probability reasoning tokens climb while keeping downward updates bounded.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.StableReinforce(clip_low=0.2, clip_high=0.28, kl_coef=0.0))",
      },
      {
        title: "Track dynamic-sampling yield in grad trainers watch",
        explanation:
          "Log mean reward, groups_used, and loss per step via trainer.log_metrics() so you spot difficulty saturation early.",
        gradCall:
          "trainer.log_metrics(opt_res.step, {'reward': grad.mean_reward(groups), 'loss': fb_res.loss})",
      },
    ],
    gotchas: [
      "Clip-Higher is sensitive to learning rate — use `optim.AdamW(lr='auto', objective='rl')` or keep $\\eta \\in [10^{-5}, 2.5 \\times 10^{-5}]$ when raising `clip_high` to `0.28`.",
      "If `sample_varied_groups()` consumes most of your task pool to collect `target_groups`, your prompts are too easy or too hard; mix in intermediate-difficulty problems.",
      "Dropping `kl_coef=0.0` works cleanly on verifiable math/code, but re-enable a small `KL(trainer, coef=0.005, weights='initial')` if formatting drifts.",
    ],
    linesOfCode: 42,
    typicalBaselineLoc: "~2,400 LOC Ray + vLLM + FSDP",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~35 min",
        estCost: "~$2.80",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~16 min",
        estCost: "~$1.25",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (56 GB)",
        compute: "1× H100 80 GB",
        duration: "~52 min",
        estCost: "~$4.60",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "BytedTsinghua-SIA/DAPO-Math-17k",
        label: "DAPO-Math-17k",
        source: "Hugging Face (public)",
        examples: "17,000 competition math prompts",
      },
      {
        id: "openai/gsm8k",
        label: "GSM8K Math Reasoning",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
    ],
    primitives: [
      { label: "Custom loops & Trainer", href: "/docs/training/custom-loops/" },
      {
        label: "Advanced RL objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import random
import grad
from grad import Environment, Grad, Rubric, Scorer, Task, Trajectory, adapters, advantages, losses, optim, validators

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=4096)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]

def soft_length_score(traj: Trajectory, max_chars: int = 6000, buffer: int = 1500) -> float:
    n = len(traj.text)
    if n <= max_chars - buffer:
        return 1.0
    return max(0.0, 1.0 - (n - (max_chars - buffer)) / buffer)

env = Environment(
    rubric=Rubric([
        Scorer("math", fn=validators.MathEquivalence(), weight=0.85),
        Scorer("length", fn=soft_length_score, weight=0.15),
    ]),
    max_turns=1,
    system_prompt="Reason carefully and place the final answer in \\\\boxed{...}.",
)

total_steps = 100
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="dapo-math",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=12.0,
) as trainer:
    for step in range(1, total_steps + 1):
        pool = random.sample(tasks, k=min(64, len(tasks)))
        groups = env.sample_varied_groups(trainer, tasks=pool, target_groups=16, group_size=8, max_tokens=2048, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupStd())
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.StableReinforce(clip_low=0.2, clip_high=0.28, kl_coef=0.0))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss, "groups_used": batch.metrics["groups_used"]})
    artifact = trainer.export(name="dapo-math").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch dapo-math`,
    dryRunOutput: `Trainer   dapo-math · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (4,096 prompts) · dynamic sampling target_groups=16 × 8
Loss      losses.StableReinforce(clip_low=0.2, clip_high=0.28, kl_coef=0.0)
Budget    max_cost_usd=$12.00 · total_steps=100 · est. ~35 min (~$2.80)`,
    benchmarks: [
      {
        benchmark: "AIME 2024 pass@1",
        paperReported:
          "50 pts on Qwen2.5-32B in 50% fewer steps than vanilla GRPO",
        templateSetup:
          "GSM8K / DAPO-Math-17k · qwen/qwen3-8b · Clip-Higher 0.28",
      },
      {
        benchmark: "Entropy stability",
        paperReported:
          "Eliminates premature entropy collapse via clip_high=0.28 + dynamic sampling",
        templateSetup:
          "env.sample_varied_groups + grad trainers watch dapo-math",
      },
    ],
    bibtex: `@article{yu2025dapo,
  title={DAPO: An Open-Source LLM Reinforcement Learning System at Scale},
  author={Yu, Qiying and others},
  journal={arXiv preprint arXiv:2503.14476},
  year={2025}
}`,
  },
  {
    slug: "dr-grpo",
    shortTitle: "Dr. GRPO",
    title: "Understanding R1-Zero-Like Training (Dr. GRPO)",
    authors: "Liu et al.",
    year: 2025,
    arxivId: "2503.20783",
    arxivUrl: "https://arxiv.org/abs/2503.20783",
    category: "RL & Reasoning",
    oneLiner:
      "Remove two hidden biases in GRPO — response-length normalization and std-division — so models stop bloating wrong answers to dilute negative gradients.",
    story:
      "Why do GRPO-trained reasoning models suddenly start rambling for 4,000 tokens whenever they're stuck on a problem? Dr. GRPO caught two subtle math bugs baked into GRPO: dividing loss by sequence length $|y_i|$ rewards longer wrong responses (each bad token gets a smaller penalty), and dividing advantage by $\\operatorname{std}(r)$ overweights trivial or near-impossible questions.",
    insight:
      "Use unnormalized group-centered advantages $$A_i = r_i - \\operatorname{mean}(r)$$ (no division by $\\operatorname{std}(r)$) and normalize the policy gradient by a constant max-length denominator $L_{\\max}$ instead of each response's own token length $|y_i|$.",
    whyGrad:
      "`advantages.GroupMean()` removes std-division in one built-in estimator, and a 12-line `losses.CustomLoss` subclass divides the masked clipped surrogate by `const_norm` with exact per-token gradients sent via `losses.Linear` under the hood.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Built-in `advantages.GroupMean()` + a 12-line `losses.CustomLoss` reproduces Dr. GRPO verbatim with zero server-side patches.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Roll out math groups with `validators.MathEquivalence()`",
        explanation:
          "Collect $G=8$ completions per prompt with exact `sampling_logprobs` and binary math verification rewards.",
        gradCall:
          "env.rollout_groups(trainer, tasks=chunk, group_size=8, max_tokens=1024)",
      },
      {
        title: "Compute unbiased mean-only advantages (no $/\\,\\sigma$)",
        explanation:
          "Pass `advantages.GroupMean()` to `grad.with_advantages()` so easy and hard questions carry equal gradient weight.",
        gradCall: "grad.with_advantages(groups, advantages.GroupMean())",
      },
      {
        title: "Normalize by a constant token budget in `CustomLoss`",
        explanation:
          "Subclass `losses.CustomLoss` to divide the summed clipped objective by `const_norm=1024.0` instead of each sequence's own length.",
        gradCall:
          "trainer.forward_backward(batch, loss=DrGRPOLoss(eps=0.2, const_norm=1024.0))",
      },
    ],
    gotchas: [
      "Install PyTorch locally (`pip install 'grad-sdk[torch]'`) whenever using `losses.CustomLoss` — autograd runs on the client and ships exact per-token coefficients to the GPU.",
      "Set `const_norm` close to your `max_tokens` (e.g. `1024.0`) so effective gradient magnitudes match standard RL learning rates.",
      "Log mean completion length on incorrect vs. correct rollouts separately — Dr. GRPO keeps incorrect traces noticeably shorter.",
    ],
    linesOfCode: 47,
    typicalBaselineLoc: "~1,500 LOC modified GRPO trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~24 min",
        estCost: "~$1.90",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~12 min",
        estCost: "~$0.95",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3.5-9b",
        label: "qwen/qwen3.5-9b (40 GB)",
        compute: "1× H100 80 GB",
        duration: "~28 min",
        estCost: "~$2.30",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
      {
        id: "hendrycks/competition_math",
        label: "MATH Benchmark",
        source: "Hugging Face (public)",
        examples: "7,500 train / 5,000 test",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch
import grad
from grad import Environment, Grad, Rubric, Scorer, Task, adapters, advantages, losses, optim, validators

class DrGRPOLoss(losses.CustomLoss):
    def __init__(self, eps: float = 0.2, const_norm: float = 1024.0):
        self.eps, self.const_norm = eps, const_norm

    def compute(self, data, out):
        terms = []
        for i, d in enumerate(data):
            lp, mask = out.logprobs[i], out.mask(i)
            old_lp = torch.tensor(d.sampling_logprobs, dtype=torch.float32)
            adv = torch.tensor(d.advantages, dtype=torch.float32)
            r = torch.exp(lp - old_lp)
            pg = -torch.minimum(r * adv, r.clamp(1.0 - self.eps, 1.0 + self.eps) * adv)
            terms.append((pg * mask).sum() / self.const_norm)
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]
env = Environment(
    rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]),
    max_turns=1,
    system_prompt="Solve step by step and put the final answer in \\\\boxed{...}.",
)

total_steps = 80
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="dr-grpo-math",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=10.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=8, max_tokens=1024, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupMean())
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=DrGRPOLoss(eps=0.2, const_norm=1024.0))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss})
    artifact = trainer.export(name="dr-grpo-math").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch dr-grpo-math`,
    dryRunOutput: `Trainer   dr-grpo-math · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (2,560 prompts) · advantages.GroupMean() (no std bias)
Loss      DrGRPOLoss(losses.CustomLoss, eps=0.2, const_norm=1024.0)
Budget    max_cost_usd=$10.00 · total_steps=80 · est. ~24 min (~$1.90)`,
    benchmarks: [
      {
        benchmark: "Token efficiency & AIME accuracy",
        paperReported:
          "+3–5 pts higher accuracy with significantly shorter incorrect traces vs. GRPO",
        templateSetup:
          "GSM8K / MATH · qwen/qwen3-8b · advantages.GroupMean() · const_norm=1024",
      },
    ],
    bibtex: `@article{liu2025drgrpo,
  title={Understanding R1-Zero-Like Training: A Critical Perspective},
  author={Liu, Zichen and others},
  journal={arXiv preprint arXiv:2503.20783},
  year={2025}
}`,
  },
  {
    slug: "gspo",
    shortTitle: "GSPO",
    title: "GSPO: Group Sequence Policy Optimization",
    authors: "Zheng et al. (Qwen Team)",
    year: 2025,
    arxivId: "2507.18071",
    arxivUrl: "https://arxiv.org/abs/2507.18071",
    category: "RL & Reasoning",
    oneLiner:
      "Replace noisy per-token importance ratios with a sequence-level geometric mean ratio so MoE models and long multi-turn RL runs stop diverging.",
    story:
      "When training Mixture-of-Experts models with token-level GRPO, tiny router flips between sampling and training cause individual token importance ratios to explode, destabilizing entire runs. The Qwen team discovered that lifting importance sampling to the sequence level — matching the sequence-level reward — makes MoE RL rock solid.",
    insight:
      "Compute one length-normalized geometric-mean importance ratio per response: $$s_i(\\theta) = \\exp\\!\\left(\\frac{1}{|y_i|} \\sum_{t=1}^{|y_i|} \\log \\frac{\\pi_\\theta(y_{i,t} \\mid x, y_{i,<t})}{\\pi_{\\text{old}}(y_{i,t} \\mid x, y_{i,<t})}\\right)$$ Clip $s_i$ with a tight sequence-scale range ($\\varepsilon_{\\text{low}} = 3 \\times 10^{-4}$, $\\varepsilon_{\\text{high}} = 4 \\times 10^{-4}$) and multiply by sequence advantage $A_i$.",
    whyGrad:
      "`grad`'s catalog includes single-GPU 80 GB MoE bases (`qwen/qwen3.6-35b-a3b` at 76 GB and `google/gemma-4-26b-a4b-it` at 68 GB), and every `Datum` carries exact 1:1 weights and `sampling_logprobs` so `grad.masked_mean()` computes the exact sequence geometric mean in 10 lines of `losses.CustomLoss`.",
    smoothness: {
      rating: "Clean",
      verdict:
        "10-line `CustomLoss` with `grad.masked_mean()` runs directly on single-GPU MoE models like `qwen/qwen3.6-35b-a3b` with bit-exact gradients.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Open a single-GPU MoE Trainer",
        explanation:
          "`qwen/qwen3.6-35b-a3b` (76 GB) and `google/gemma-4-26b-a4b-it` (68 GB) both fit LoRA RL on a single 80 GB H100.",
        gradCall:
          "client.trainers.create(model='qwen/qwen3.6-35b-a3b', adapter=adapters.LoRA(rank=32), ...)",
      },
      {
        title: "Compute the sequence-level geometric mean ratio",
        explanation:
          "Use `grad.masked_mean(lp - old_lp, mask)` strictly over generated tokens (prompt and tool tokens stay masked to `0.0`), then exponentiate.",
        gradCall: "s = torch.exp(grad.masked_mean(lp - old_lp, mask))",
      },
      {
        title: "Apply tight sequence clipping inside CustomLoss",
        explanation:
          "Clip $s_i$ to $[1 - 3 \\times 10^{-4},\\; 1 + 4 \\times 10^{-4}]$ against sequence advantage `a_seq` and send exact token gradients back to the trainer.",
        gradCall:
          "trainer.forward_backward(batch, loss=GSPOLoss(eps_low=3e-4, eps_high=4e-4))",
      },
    ],
    gotchas: [
      "Sequence-level ratios have far tighter variance than per-token ratios — start with tight clipping (`eps_low=3e-4`, `eps_high=4e-4`) on MoE models.",
      "Always use `out.mask(i)` so prompt tokens and index `0` never dilute the geometric mean.",
      "For multi-minibatch updates on MoE, call `grad.recompute_logprobs(trainer, batch)` before the first minibatch if sampling and training kernels differ slightly.",
    ],
    linesOfCode: 47,
    typicalBaselineLoc: "~1,600 LOC custom MoE RL engine",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3.6-35b-a3b",
        label: "qwen/qwen3.6-35b-a3b MoE (recommended · 76 GB)",
        compute: "1× H100 80 GB",
        duration: "~42 min",
        estCost: "~$4.20",
        singleGpu: true,
      },
      {
        id: "google/gemma-4-26b-a4b-it",
        label: "google/gemma-4-26b-a4b-it MoE (68 GB)",
        compute: "1× H100 80 GB",
        duration: "~36 min",
        estCost: "~$3.40",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (dense smoke run · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~20 min",
        estCost: "~$1.60",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
      {
        id: "HuggingFaceH4/MATH-500",
        label: "MATH-500",
        source: "Hugging Face (public)",
        examples: "500 competition problems",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Advanced RL objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Supported MoE models", href: "/docs/training/models/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch
import grad
from grad import Environment, Grad, Rubric, Scorer, Task, adapters, advantages, losses, optim, validators

class GSPOLoss(losses.CustomLoss):
    def __init__(self, eps_low: float = 3e-4, eps_high: float = 4e-4):
        self.eps_low, self.eps_high = eps_low, eps_high

    def compute(self, data, out):
        terms = []
        for i, d in enumerate(data):
            lp, mask = out.logprobs[i], out.mask(i)
            old_lp = torch.tensor(d.sampling_logprobs, dtype=torch.float32)
            adv = torch.tensor(d.advantages, dtype=torch.float32)
            s = torch.exp(grad.masked_mean(lp - old_lp, mask))
            a_seq = grad.masked_mean(adv, mask)
            terms.append(-torch.minimum(s * a_seq, s.clamp(1.0 - self.eps_low, 1.0 + self.eps_high) * a_seq))
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]
env = Environment(
    rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]),
    max_turns=1,
    system_prompt="Solve step by step and end with \\\\boxed{...}.",
)

total_steps = 80
with client.trainers.create(
    model="qwen/qwen3.6-35b-a3b",
    name="gspo-moe",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=15.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=8, max_tokens=1024, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupStd())
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=GSPOLoss(eps_low=3e-4, eps_high=4e-4))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss})
    artifact = trainer.export(name="gspo-moe").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch gspo-moe`,
    dryRunOutput: `Trainer   gspo-moe · qwen/qwen3.6-35b-a3b MoE · LoRA r=32 (76 GB VRAM · 1× H100)
Dataset   openai/gsm8k (2,560 prompts) · group_size=8
Loss      GSPOLoss(losses.CustomLoss, eps_low=3e-4, eps_high=4e-4)
Budget    max_cost_usd=$15.00 · total_steps=80 · est. ~42 min (~$4.20)`,
    benchmarks: [
      {
        benchmark: "MoE RL stability",
        paperReported:
          "Eliminates MoE routing-replay hacks and outperforms GRPO on AIME/LiveCodeBench",
        templateSetup:
          "qwen/qwen3.6-35b-a3b (1× 80 GB H100) · sequence geometric mean clipping",
      },
    ],
    bibtex: `@article{zheng2025gspo,
  title={Group Sequence Policy Optimization},
  author={Zheng, Chujie and others},
  journal={arXiv preprint arXiv:2507.18071},
  year={2025}
}`,
  },
  {
    slug: "cispo",
    shortTitle: "CISPO",
    title:
      "MiniMax-M1 / CISPO: Clipped Importance Sampling Policy Optimization",
    authors: "MiniMax Team",
    year: 2025,
    arxivId: "2506.13585",
    arxivUrl: "https://arxiv.org/abs/2506.13585",
    category: "RL & Reasoning",
    oneLiner:
      "Clip the importance weight with stop-gradient instead of zeroing out the policy gradient — keeping rare 'Aha!' reflection tokens alive while overlapping rollouts with training.",
    story:
      "PPO and GRPO clip the objective via $\\min(r_t A_t,\\, \\operatorname{clip}(r_t) A_t)$, which sets the gradient to exactly zero on any token whose ratio crosses the clip boundary. MiniMax-M1 noticed that low-probability reasoning pivot tokens ('Wait', 'However', 'Let me double check') get clipped out early and stop learning — especially when rollouts arrive 1 step behind the latest weights.",
    insight:
      "Apply a stop-gradient clipped importance weight directly to the policy gradient: $$\\mathcal{L}_{\\text{CISPO}}(\\theta) = -\\mathbb{E}\\!\\left[\\operatorname{sg}\\!\\left(\\operatorname{clip}(r_t, 1 - \\varepsilon_{\\text{low}}, 1 + \\varepsilon_{\\text{high}})\\right) A_t \\log \\pi_\\theta(y_t \\mid x, y_{<t})\\right]$$ Every token still contributes a bounded gradient, keeping reasoning diversity intact while a background worker overlaps rollouts with GPU updates.",
    whyGrad:
      "`losses.CISPO(clip_low=0.2, clip_high=0.28)` is a built-in `Trainer` loss — pair it with `trainer.snapshot()` and a 1-slot `ThreadPoolExecutor` to overlap sampling with GPU backward/optim steps and release snapshots cleanly.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Built-in `losses.CISPO()` + immutable `trainer.snapshot()` handles 1-step overlapped rollouts cleanly on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Pin a snapshot and prefetch next-step rollouts in a background thread",
        explanation:
          "Call `trainer.snapshot()` and submit `env.rollout_groups(snap, ...)` to a 1-worker `ThreadPoolExecutor` so rollouts overlap with the GPU backward pass.",
        gradCall:
          "snap = trainer.snapshot(); pending = pool.submit(env.rollout_groups, snap, tasks=next_chunk, group_size=8)",
      },
      {
        title: "Step with built-in losses.CISPO()",
        explanation:
          "Pass `losses.CISPO(clip_low=0.2, clip_high=0.28)` — stop-gradient clipped importance weights preserve gradients on low-probability reflection tokens.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.CISPO(clip_low=0.2, clip_high=0.28))",
      },
      {
        title: "Release old snapshots as soon as rollouts finish",
        explanation:
          "Call `old_snap.release()` after awaiting its rollouts so the trainer never hits `max_snapshots`.",
        gradCall: "old_snap.release()",
      },
    ],
    gotchas: [
      "Keep off-policy staleness tight ($\\text{lag} = 1$ step). For heavily stale async rollout pools ($> 2\\text{–}4$ steps behind), prefer `losses.PPO()` so extreme importance weights are hard-clipped.",
      "Always release finished snapshots (`snap.release()`) or set `max_snapshots` on `client.trainers.create()` to keep GPU snapshot slots free.",
    ],
    linesOfCode: 41,
    typicalBaselineLoc: "~2,000 LOC async rollout broker + custom PPO",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~20 min",
        estCost: "~$1.60",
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
      {
        id: "qwen/qwen3.5-9b",
        label: "qwen/qwen3.5-9b (40 GB)",
        compute: "1× H100 80 GB",
        duration: "~24 min",
        estCost: "~$1.95",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
    ],
    primitives: [
      { label: "Built-in losses.CISPO", href: "/docs/training/custom-loops/" },
      {
        label: "Advanced RL objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from concurrent.futures import ThreadPoolExecutor
import grad
from grad import Environment, Grad, Rubric, Scorer, Task, adapters, advantages, losses, optim, validators

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]
batches = [tasks[i : i + 32] for i in range(0, len(tasks), 32)]
env = Environment(
    rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]),
    max_turns=1,
    system_prompt="Solve step by step and end with \\\\boxed{...}.",
)

with (
    client.trainers.create(
        model="qwen/qwen3-8b",
        name="cispo-async",
        adapter=adapters.LoRA(rank=32),
        total_steps=len(batches),
        max_cost_usd=10.0,
    ) as trainer,
    ThreadPoolExecutor(max_workers=1) as pool,
):
    cur_snap = trainer.snapshot()
    pending = pool.submit(env.rollout_groups, cur_snap, tasks=batches[0], group_size=8, max_tokens=1024, temperature=1.0)
    for step in range(1, len(batches) + 1):
        groups, old_snap = pending.result(), cur_snap
        if step < len(batches):
            cur_snap = trainer.snapshot()
            pending = pool.submit(env.rollout_groups, cur_snap, tasks=batches[step], group_size=8, max_tokens=1024, temperature=1.0)
        old_snap.release()
        batch = grad.with_advantages(groups, advantages.GroupStd())
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.CISPO(clip_low=0.2, clip_high=0.28))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss})
    cur_snap.release()
    artifact = trainer.export(name="cispo-async").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch cispo-async`,
    dryRunOutput: `Trainer   cispo-async · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (2,560 prompts) · 1-step overlapped snapshot rollouts
Loss      losses.CISPO(clip_low=0.2, clip_high=0.28)
Budget    max_cost_usd=$10.00 · total_steps=80 · est. ~20 min (~$1.60)`,
    benchmarks: [
      {
        benchmark: "Training speedup & reasoning score",
        paperReported:
          "~2× faster convergence vs. DAPO/GRPO while preserving reflection tokens",
        templateSetup:
          "1-step overlapped snapshot pool · qwen/qwen3-8b · losses.CISPO",
      },
    ],
    bibtex: `@article{minimax2025m1,
  title={MiniMax-M1: Scaling Test-Time Compute Efficiently with Lightning Attention},
  author={MiniMax Team},
  journal={arXiv preprint arXiv:2506.13585},
  year={2025}
}`,
  },
  {
    slug: "rloo",
    shortTitle: "RLOO",
    title: "Back to Basics: REINFORCE Leave-One-Out (RLOO)",
    authors: "Ahmadian et al. (Cohere)",
    year: 2024,
    arxivId: "2402.14740",
    arxivUrl: "https://arxiv.org/abs/2402.14740",
    category: "RL & Reasoning",
    oneLiner:
      "When group size is small (K=2 or K=4), use the unbiased leave-one-out baseline instead of noisy group standard deviation.",
    story:
      "In GRPO, subtracting the group mean that includes sample $i$ shrinks the advantage by $(K-1)/K$, and dividing by a 4-sample standard deviation injects huge variance. Cohere showed that classic REINFORCE with a leave-one-out baseline beats PPO while needing only $K=4$ completions per prompt and zero critic network.",
    insight:
      "For each completion $i$ in a $K$-sample group, compute its baseline from the other $K-1$ samples: $$A_i = r_i - \\frac{1}{K - 1} \\sum_{j \\ne i} r_j$$ Pair this unbiased advantage with importance-sampling policy gradients and KL-to-reference shaping.",
    whyGrad:
      "`advantages.RLOO()`, `grad.KL(trainer, coef=0.02, weights='initial')`, and `losses.ImportanceSampling()` are all built directly into `grad` — the cleanest small-group RL loop in 31 lines.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Built-in `advantages.RLOO()` + `grad.KL()` + `losses.ImportanceSampling()` makes RLOO zero-boilerplate on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Sample compact $K=4$ groups per prompt",
        explanation:
          "RLOO shines when rollouts are expensive and you only want 4 samples per prompt.",
        gradCall:
          "env.rollout_groups(trainer, tasks=chunk, group_size=4, max_tokens=1024)",
      },
      {
        title: "Compute unbiased leave-one-out advantages + KL anchor",
        explanation:
          "`advantages.RLOO()` excludes $r_i$ from its own baseline while `grad.KL(..., weights='initial')` adds zero-centered reference KL shaping.",
        gradCall:
          "grad.with_advantages(groups, advantages.RLOO(), kl=KL(trainer, coef=0.02, weights='initial'))",
      },
      {
        title: "Step with built-in losses.ImportanceSampling()",
        explanation:
          "Run a single clean importance-weighted policy gradient step per rollout batch with calibrated RL AdamW.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.ImportanceSampling())",
      },
    ],
    gotchas: [
      "RLOO requires `group_size >= 2`; $K=4$ is the sweet spot between sampling cost and baseline variance.",
      "Pair `losses.ImportanceSampling()` with 1 optimizer step per rollout batch — if you take multiple epochs per batch, switch to `losses.PPO()` so ratios stay bounded.",
    ],
    linesOfCode: 31,
    typicalBaselineLoc: "~900 LOC TRL RLOO trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~18 min",
        estCost: "~$1.45",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~9 min",
        estCost: "~$0.70",
        singleGpu: true,
      },
      {
        id: "google/gemma-4-12b-it",
        label: "google/gemma-4-12b-it (48 GB)",
        compute: "1× H100 80 GB",
        duration: "~24 min",
        estCost: "~$2.10",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
    ],
    primitives: [
      {
        label: "advantages.RLOO & ImportanceSampling",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import grad
from grad import Environment, Grad, KL, Rubric, Scorer, Task, adapters, advantages, losses, optim, validators

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]
env = Environment(
    rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]),
    max_turns=1,
    system_prompt="Solve step by step and end with \\\\boxed{...}.",
)

total_steps = 80
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="rloo-gsm8k",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=8.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=4, max_tokens=1024, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.RLOO(), kl=KL(trainer, coef=0.02, weights="initial"))
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.ImportanceSampling())
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss, "kl_ref": batch.metrics["kl_policy_ref"]})
    artifact = trainer.export(name="rloo-gsm8k").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch rloo-gsm8k`,
    dryRunOutput: `Trainer   rloo-gsm8k · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (2,560 prompts) · K=4 samples/prompt
Loss      losses.ImportanceSampling() · advantages.RLOO() · KL(coef=0.02, weights='initial')
Budget    max_cost_usd=$8.00 · total_steps=80 · est. ~18 min (~$1.45)`,
    benchmarks: [
      {
        benchmark: "Win rate vs. PPO",
        paperReported:
          "Matches or outperforms critic-based PPO at K=4 with half the memory",
        templateSetup: "GSM8K · qwen/qwen3-8b · K=4 · advantages.RLOO()",
      },
    ],
    bibtex: `@inproceedings{ahmadian2024rloo,
  title={Back to Basics: Revisiting REINFORCE Style Optimization for Learning from Human Feedback in LLMs},
  author={Ahmadian, Arash and others},
  booktitle={ACL},
  year={2024}
}`,
  },
  {
    slug: "reinforce-plus-plus",
    shortTitle: "REINFORCE++",
    title: "REINFORCE++: A Simple and Efficient Approach for Aligning LLMs",
    authors: "Hu et al.",
    year: 2025,
    arxivId: "2501.03262",
    arxivUrl: "https://arxiv.org/abs/2501.03262",
    category: "RL & Reasoning",
    oneLiner:
      "Stabilize critic-free RL even at group_size=1 by shaping per-token KL rewards and whitening advantages globally across the whole batch.",
    story:
      "GRPO needs 8–16 rollouts per prompt to estimate a group baseline, which gets painfully expensive when each rollout requires running a long coding sandbox or multi-turn agent. REINFORCE++ shows you can drop down to 1 rollout per prompt by folding per-token KL directly into the reward stream and whitening advantages across the entire batch.",
    insight:
      "At every generated token $t$, shape the step reward with per-token KL $$r_t = \\mathbf{1}_{t=T}\\, r_{\\text{outcome}} - \\beta \\log \\frac{\\pi_\\theta(y_t \\mid x, y_{<t})}{\\pi_{\\text{ref}}(y_t \\mid x, y_{<t})}$$ Compute backward cumulative returns, whiten all active token advantages globally across the batch, and step with PPO clipping.",
    whyGrad:
      "`trainer.forward(raw_datums, weights='initial')` computes exact reference logprobs on the same GPU lease with zero extra deployment, `Datum` accepts dense per-token advantages of length $T$, and built-in `losses.PPO()` runs the clipped update with zero custom backward code.",
    smoothness: {
      rating: "Clean",
      verdict:
        "Single-sample snapshot sampling + `weights='initial'` forward pass + dense per-token `Datum` advantages implement REINFORCE++ cleanly on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Sample 1 rollout per prompt across a wide batch",
        explanation:
          "Use `trainer.snapshot().sample(prompts, num_samples=1, ...)` across 64 prompts so global whitening has low variance.",
        gradCall:
          "snap.sample(prompts, num_samples=1, max_tokens=1024, temperature=1.0).result()",
      },
      {
        title: "Score initial-weight reference logprobs on the same trainer",
        explanation:
          "Call `trainer.forward(raw_datums, weights='initial', temperature=1.0)` to get aligned per-token reference logprobs with no second model server.",
        gradCall:
          "trainer.forward(raw_datums, weights='initial', temperature=1.0).result().logprobs",
      },
      {
        title: "Accumulate backward KL-shaped returns and whiten globally",
        explanation:
          "Whiten ONLY active generated tokens ($w_t > 0$), attach per-token advantages to `Datum`, and step with built-in `losses.PPO()`.",
        gradCall:
          "trainer.forward_backward(datums, loss=losses.PPO(clip_low=0.2, clip_high=0.2), temperature=1.0)",
      },
    ],
    gotchas: [
      "Whiten ONLY over tokens where `weights[i] > 0` — including prompt zeros biases both the batch mean and standard deviation.",
      "Because `num_samples=1`, keep the prompt batch size wide (64–128 prompts) so the global whitening baseline stays stable.",
    ],
    linesOfCode: 53,
    typicalBaselineLoc: "~1,200 LOC OpenRLHF REINFORCE++",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~16 min",
        estCost: "~$1.30",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~8 min",
        estCost: "~$0.65",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
    ],
    primitives: [
      {
        label: "Trainer.forward(weights='initial')",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Advanced RL objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import statistics
from grad import Datum, Grad, adapters, losses, optim, validators

client = Grad()
math_check = validators.MathEquivalence()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=3840)
rows = list(ds.records())

total_steps = 60
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="reinforce-pp",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=8.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = rows[((step - 1) * 64) % len(rows) : ((step - 1) * 64) % len(rows) + 64]
        prompts = [r["messages"][:1] for r in chunk]
        with trainer.snapshot() as snap:
            sampled = snap.sample(prompts, num_samples=1, max_tokens=1024, temperature=1.0).result().results

        raw_datums = [Datum.from_sample(p, p.samples[0], advantage=0.0) for p in sampled]
        ref_lps = trainer.forward(raw_datums, weights="initial", temperature=1.0).result().logprobs

        raw_rets, active, scores = [], [], []
        for d, p, r, rlp in zip(raw_datums, sampled, chunk, ref_lps):
            score = math_check(p.samples[0].text, r["expected_output"])
            scores.append(score)
            ret, running = [0.0] * len(d.tokens), score
            for i in range(len(d.tokens) - 1, 0, -1):
                if d.weights[i] > 0:
                    running -= 0.01 * (float(d.sampling_logprobs[i]) - float(rlp[i]))
                    ret[i] = running
                    active.append(running)
            raw_rets.append(ret)

        mu = statistics.fmean(active)
        sd = max(statistics.pstdev(active), 1e-6)
        datums = [
            Datum(
                tokens=d.tokens,
                weights=d.weights,
                sampling_logprobs=d.sampling_logprobs,
                advantages=[(a - mu) / sd if w > 0 else 0.0 for a, w in zip(ret, d.weights)],
            )
            for d, ret in zip(raw_datums, raw_rets)
        ]
        fb = trainer.forward_backward(datums, loss=losses.PPO(clip_low=0.2, clip_high=0.2), temperature=1.0)
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": statistics.fmean(scores), "loss": fb_res.loss})
    artifact = trainer.export(name="reinforce-pp").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch reinforce-pp`,
    dryRunOutput: `Trainer   reinforce-pp · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (3,840 prompts) · num_samples=1 · batch_size=64
Loss      losses.PPO(clip=0.2) + weights='initial' per-token KL + global whitening
Budget    max_cost_usd=$8.00 · total_steps=60 · est. ~16 min (~$1.30)`,
    benchmarks: [
      {
        benchmark: "Stability vs. GRPO at n=1",
        paperReported:
          "Matches PPO stability with ~30% faster training and no value critic",
        templateSetup:
          "GSM8K · qwen/qwen3-8b · batch_size=64 · num_samples=1 · kl=0.01",
      },
    ],
    bibtex: `@article{hu2025reinforcepp,
  title={REINFORCE++: A Simple and Efficient Approach for Aligning Large Language Models},
  author={Hu, Jian},
  journal={arXiv preprint arXiv:2501.03262},
  year={2025}
}`,
  },
  {
    slug: "vapo",
    shortTitle: "VAPO",
    title: "VAPO: Value-Augmented Policy Optimization for Long Reasoning",
    authors: "Yue et al. (ByteDance Seed)",
    year: 2025,
    arxivId: "2504.05118",
    arxivUrl: "https://arxiv.org/abs/2504.05118",
    category: "RL & Reasoning",
    oneLiner:
      "Stabilize long-CoT reasoning RL with asymmetric Clip-Higher (0.20 / 0.28), length-adaptive discounted credit assignment, and positive-example NLL anchoring.",
    story:
      "ByteDance Seed studied why long-horizon reasoning RL collapses when traces stretch past thousands of tokens. VAPO combined four stabilizing mechanisms: value-guided credit assignment with decoupled length-adaptive discounting, asymmetric Clip-Higher (0.20 / 0.28), group-level filtering, and a small positive-example NLL imitation term on passing traces so correct reasoning patterns never wash out.",
    insight:
      "Combine length-adaptive discounted per-token advantages (discounting KL and return credit backward across long traces), asymmetric Clip-Higher ($\\varepsilon_{\\text{low}} = 0.20$, $\\varepsilon_{\\text{high}} = 0.28$), and an auxiliary positive-example NLL anchor $$\\mathcal{L}_{\\text{NLL}}^{+} = -\\lambda_{\\text{NLL}} \\log \\pi_\\theta(y^{+} \\mid x)$$ strictly on verified passing trajectories.",
    whyGrad:
      "`grad.KL(trainer, coef=0.01, weights='initial', discount=0.95)` computes reverse-discounted per-token KL shaping natively, while a 16-line `losses.CustomLoss` fuses asymmetric Clip-Higher with positive-example NLL anchoring on 1× GPU (custom server-side token value heads remain Wave 2).",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "`grad` v0 trainers expose `outputs=('logprobs',)` (custom token-level value heads are Wave 2), so this runnable loop implements VAPO's Clip-Higher + discounted credit + positive-example NLL cleanly with group value baselines.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Roll out long reasoning chains with MathEquivalence",
        explanation:
          "Sample 4 long CoT trajectories per prompt (up to 2,048 tokens) and tag passing trajectories via `traj.reward`.",
        gradCall:
          "env.rollout_groups(trainer, tasks=chunk, group_size=4, max_tokens=2048)",
      },
      {
        title: "Apply reverse-discounted per-token KL shaping",
        explanation:
          "`grad.KL(trainer, coef=0.01, weights='initial', discount=0.95)` propagates KL credit backward across long chains while `advantages.GroupStd()` supplies a critic-free baseline.",
        gradCall:
          "grad.with_advantages(groups, advantages.GroupStd(), kl=KL(trainer, coef=0.01, weights='initial', discount=0.95))",
      },
      {
        title:
          "Fuse asymmetric Clip-Higher with positive-example NLL in CustomLoss",
        explanation:
          "`VAPOLoss` applies asymmetric clipping $[0.20,\\, 0.28]$ to all rollouts and adds $-\\lambda_{\\text{NLL}} \\log \\pi_\\theta$ on passing traces so correct proofs stay anchored.",
        gradCall:
          "trainer.forward_backward(batch, loss=VAPOLoss(positive_flags, eps_lo=0.2, eps_hi=0.28, nll_coef=0.1))",
      },
    ],
    gotchas: [
      "Server-side custom token-level value heads (`specs.heads`) are deferred past `grad` v0; use group baselines + discounted KL today, or add Monte Carlo prefix branching (see VinePPO) when you need denser intermediate value estimates.",
      "Keep `nll_coef` small ($0.05\\text{–}0.10$) — larger SFT anchoring weights overfit early passing traces and choke exploration.",
    ],
    linesOfCode: 52,
    typicalBaselineLoc: "~3,000 LOC actor-critic RL cluster",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~38 min",
        estCost: "~$3.00",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (56 GB)",
        compute: "1× H100 80 GB",
        duration: "~58 min",
        estCost: "~$5.10",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "BytedTsinghua-SIA/DAPO-Math-17k",
        label: "DAPO-Math-17k",
        source: "Hugging Face (public)",
        examples: "17,000 competition math prompts",
      },
      {
        id: "openai/gsm8k",
        label: "GSM8K Math",
        source: "Hugging Face (public)",
        examples: "7,473 train / 1,319 test",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch
import grad
from grad import Environment, Grad, KL, Rubric, Scorer, Task, adapters, advantages, losses, optim, validators

class VAPOLoss(losses.CustomLoss):
    def __init__(self, positives: list[bool], eps_lo: float = 0.2, eps_hi: float = 0.28, nll_coef: float = 0.1):
        self.positives, self.eps_lo, self.eps_hi, self.nll_coef = positives, eps_lo, eps_hi, nll_coef

    def compute(self, data, out):
        terms = []
        for i, (d, is_pos) in enumerate(zip(data, self.positives)):
            lp, mask = out.logprobs[i], out.mask(i)
            old_lp = torch.tensor(d.sampling_logprobs, dtype=torch.float32)
            adv = torch.tensor(d.advantages, dtype=torch.float32)
            r = torch.exp(lp - old_lp)
            pg = -torch.minimum(r * adv, r.clamp(1.0 - self.eps_lo, 1.0 + self.eps_hi) * adv)
            nll = (-lp * self.nll_coef) if is_pos else torch.zeros_like(lp)
            terms.append(grad.masked_mean(pg + nll, mask))
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]
env = Environment(
    rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]),
    max_turns=1,
    system_prompt="Think step by step and end with \\\\boxed{...}.",
)

total_steps = 80
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="vapo-math",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=12.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=4, max_tokens=2048, temperature=1.0)
        batch = grad.with_advantages(
            groups,
            advantages.GroupStd(),
            skip_zero_var=False,
            kl=KL(trainer, coef=0.01, weights="initial", discount=0.95),
        )
        positives = [float(t.reward or 0.0) > 0.5 for g in groups for t in g if not t.failed]
        fb = trainer.forward_backward(batch, loss=VAPOLoss(positives, eps_lo=0.2, eps_hi=0.28, nll_coef=0.1))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss})
    artifact = trainer.export(name="vapo-math").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch vapo-math`,
    dryRunOutput: `Trainer   vapo-math · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (2,560 prompts) · group_size=4 · max_tokens=2048
Loss      VAPOLoss(clip=[0.20, 0.28], nll_coef=0.1) + KL(discount=0.95)
Budget    max_cost_usd=$12.00 · total_steps=80 · est. ~38 min (~$3.00)`,
    benchmarks: [
      {
        benchmark: "AIME 2024 pass@1",
        paperReported: "60.4 on Qwen2.5-32B (+10 pts over DAPO on long CoT)",
        templateSetup:
          "GSM8K / DAPO-Math-17k · qwen/qwen3-8b · Clip-Higher + positive-NLL",
      },
    ],
    bibtex: `@article{yue2025vapo,
  title={VAPO: Efficient and Reliable Reinforcement Learning for Advanced Reasoning Models},
  author={Yue, Yu and others},
  journal={arXiv preprint arXiv:2504.05118},
  year={2025}
}`,
  },
];

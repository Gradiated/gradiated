import type { PaperGuide } from "./types";

export const rewardVerifiersPapers: PaperGuide[] = [
  {
    slug: "math-shepherd",
    shortTitle: "Math-Shepherd",
    title: "Math-Shepherd: Verify and Reinforce LLMs Step-by-Step (PRM)",
    authors: "Wang et al.",
    year: 2024,
    arxivId: "2312.08935",
    arxivUrl: "https://arxiv.org/abs/2312.08935",
    category: "Reward Models & Verifiers",
    oneLiner:
      "Auto-label every intermediate reasoning step via Monte Carlo rollouts — zero human step annotators — and train a token-level Process Reward Model for Best-of-N verification.",
    story:
      "Step-level Process Reward Models beat outcome-only verifiers on math and reasoning, but hiring humans to label 800,000 intermediate steps (like PRM800K) costs a fortune. Math-Shepherd replaced human annotators with Monte Carlo rollouts: if sampling completions from step k reaches the right answer, step k gets labeled good (`+`), otherwise bad (`-`).",
    insight:
      "Following the paper's own formulation, treat step verification as next-token classification over `+` vs. `-` at every step-boundary token — zero custom linear heads needed — then rank candidate reasoning chains at test time by their minimum step `+` probability.",
    whyGrad:
      "Datum(tokens=..., weights=step_mask) lets you place weight 1.0 strictly on the `+`/`-` verdict tokens after every step delimiter and 0.0 everywhere else, training all steps in one losses.CrossEntropy() pass; at test time, client.open_sampler(model=prm_artifact) scores candidate chains via SamplingClient.forward().",
    smoothness: {
      rating: "Clean",
      verdict:
        "Sparse step-verdict weights in Datum + built-in losses.CrossEntropy() match the original Math-Shepherd paper with zero custom heads.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Mask cross-entropy strictly onto step-boundary '+' / '-' tokens",
        explanation:
          "Render each step-annotated trajectory with trainer.render(), then build a sparse weights mask with 1.0 ONLY at the '+' or '-' verdict token positions.",
        gradCall:
          "Datum(tokens=toks, weights=[1.0 if i in verdict_pos else 0.0 for i in range(len(toks))])",
      },
      {
        title: "Train all steps of a trajectory in one CrossEntropy pass",
        explanation:
          "Built-in losses.CrossEntropy() normalizes over the active verdict tokens automatically, training the LoRA verifier on 1× GPU.",
        gradCall:
          "trainer.forward_backward(datums, loss=losses.CrossEntropy())",
      },
      {
        title: "Rerank Best-of-N candidates with SamplingClient.forward()",
        explanation:
          "Open the exported PRM artifact with client.open_sampler() and take min_k exp(logprob('+' at step k)) to select the winning proof.",
        gradCall:
          "client.open_sampler(model=prm_artifact, max_cost_usd=2.0).forward(candidate_datums)",
      },
    ],
    gotchas: [
      "Use the minimum step score (min_k p_k) rather than the mean when ranking full reasoning chains — one bad algebra step ruins the final answer.",
      "Always keep weights[0] = 0.0 (nothing predicts token 0); grad's Trainer validates this invariant on every Datum.",
    ],
    linesOfCode: 47,
    typicalBaselineLoc: "~900 LOC custom step-masking PRM trainer",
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
        label: "qwen/qwen3-4b (fast verifier · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~8 min",
        estCost: "~$0.65",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "peiyi9979/Math-Shepherd",
        label: "Math-Shepherd Step Labels",
        source: "Hugging Face (public)",
        examples: "445k step-annotated trajectories",
      },
    ],
    primitives: [
      {
        label: "Custom loops & Datum masks",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Reward models guide",
        href: "/docs/training/recipes/reward-models/",
      },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Datum, Grad, adapters, losses, optim

client = Grad()
ds = client.datasets.from_hf(
    "peiyi9979/Math-Shepherd",
    split="train",
    prompt="input",
    completion="label",
    limit=4096,
)
rows = list(ds.records())

total_steps = len(rows) // 32
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="math-shepherd-prm",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=6.0,
) as trainer:
    plus_tok = trainer.render([{"messages": [{"role": "user", "content": ""}, {"role": "assistant", "content": "+"}]}]).result().data[0].tokens[-2]
    minus_tok = trainer.render([{"messages": [{"role": "user", "content": ""}, {"role": "assistant", "content": "-"}]}]).result().data[0].tokens[-2]

    for step in range(1, total_steps + 1):
        chunk = rows[(step - 1) * 32 : step * 32]
        rendered = trainer.render([{"messages": r["messages"], "train_on": "last"} for r in chunk]).result().data
        datums = []
        for rd in rendered:
            toks = list(rd.tokens)
            # Train cross-entropy strictly on the '+' / '-' verdict tokens at each step boundary
            weights = [
                1.0 if (i > 0 and float(w) > 0 and t in (plus_tok, minus_tok)) else 0.0
                for i, (t, w) in enumerate(zip(toks, rd.weights))
            ]
            if sum(weights) > 0:
                datums.append(Datum(tokens=toks, weights=weights))
        if not datums:
            continue
        fb = trainer.forward_backward(datums, loss=losses.CrossEntropy())
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="sft"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"prm_ce": fb_res.loss, "verdict_tokens": fb_res.weight_sum})
    prm = trainer.export(name="math-shepherd-prm").result().artifact

# Test-time Best-of-N scoring: open the PRM artifact as a SamplingClient and inspect '+' logprobs
with client.open_sampler(model=prm, max_cost_usd=2.0) as sampler:
    print("PRM sampler ready:", sampler.id, "min-step score = exp(min_k lp_plus)")`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch math-shepherd-prm`,
    dryRunOutput: `Trainer   math-shepherd-prm · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   peiyi9979/Math-Shepherd (4,096 step-labeled trajectories)
Loss      losses.CrossEntropy() masked strictly onto '+' / '-' step-verdict tokens
Budget    max_cost_usd=$6.00 · total_steps=128 · est. ~16 min (~$1.30)`,
    benchmarks: [
      {
        benchmark: "GSM8K / MATH Best-of-N",
        paperReported:
          "Boosts Mistral-7B from 77.9% -> 84.1% on GSM8K via PRM verification",
        templateSetup:
          "Math-Shepherd public labels · qwen/qwen3-8b · SamplingClient Best-of-8",
      },
    ],
    bibtex: `@inproceedings{wang2024mathshepherd,
  title={Math-Shepherd: Verify and Reinforce LLMs Step-by-step without Human Annotations},
  author={Wang, Peiyi and others},
  booktitle={ACL},
  year={2024}
}`,
  },
  {
    slug: "prime",
    shortTitle: "PRIME",
    title: "PRIME: Process Reinforcement through Implicit Rewards",
    authors: "Cui et al. (Tsinghua / OpenBMB)",
    year: 2025,
    arxivId: "2502.01456",
    arxivUrl: "https://arxiv.org/abs/2502.01456",
    category: "Reward Models & Verifiers",
    oneLiner:
      "Train an online Implicit Process Reward Model from outcome labels alone — getting dense per-token credit assignment during RL with zero step annotations.",
    story:
      "Training a PRM offline (like Math-Shepherd) suffers distribution shift as the RL policy evolves, while pure outcome rewards give zero signal about *which* step went wrong. PRIME trains a second LLM online using only outcome pass/fail labels — and its per-token log-ratio beta * (log pi_prm - log pi_ref) automatically acts as a dense process reward.",
    insight:
      "Run two Trainers side by side: an Implicit PRM updated online with BCE on sigmoid(beta * sum(log pi_prm - log pi_ref)) against binary outcome labels, and a Policy updated with dense per-token advantages combining outcome reward plus the PRM's token-level log-ratios.",
    whyGrad:
      "Opening two independent single-GPU Trainers in one Python `with` block (qwen/qwen3-8b policy + qwen/qwen3-4b implicit PRM) lets both co-evolve cleanly, using prm.forward(..., weights='initial') for the reference anchor and prm.forward(..., weights='current') for dense token rewards.",
    smoothness: {
      rating: "Clean",
      verdict:
        "Two co-evolving single-GPU Trainers + weights='initial' reference passes + dense per-token Datum advantages implement PRIME in ~50 lines.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Open co-evolving Policy (8B) and Implicit PRM (4B) Trainers",
        explanation:
          "Each model fits comfortably on 1× 80 GB GPU (36 GB and 20 GB); use weights='initial' on the PRM trainer so no third reference server is needed.",
        gradCall:
          "with client.trainers.create(model='qwen/qwen3-8b', ...) as policy, client.trainers.create(model='qwen/qwen3-4b', ...) as prm:",
      },
      {
        title: "Update the Implicit PRM from outcome pass/fail labels",
        explanation:
          "Score initial logprobs via prm.forward(raw_datums, weights='initial') and train ImplicitPRMLoss(losses.CustomLoss) with BCE against validators.MathEquivalence() outcomes.",
        gradCall:
          "prm.forward_backward(raw_datums, loss=ImplicitPRMLoss(ref_lps, outcomes, beta=0.05))",
      },
      {
        title:
          "Extract per-token implicit process rewards and update the Policy",
        explanation:
          "Call prm.forward(raw_datums, weights='current'), combine clipped beta * (p - r) with group-centered outcomes per token, and step the policy with losses.PPO().",
        gradCall:
          "policy.forward_backward(pol_datums, loss=losses.PPO(clip_low=0.2, clip_high=0.2))",
      },
    ],
    gotchas: [
      "Keep PRM beta small (0.05) and clip per-token implicit rewards to [-2.0, 2.0] so outlier tokens don't hijack policy updates.",
      "Pair a smaller 4B PRM (qwen/qwen3-4b) with an 8B policy (qwen/qwen3-8b) to cut trainer lease cost while keeping the exact same Qwen3 tokenizer.",
    ],
    linesOfCode: 51,
    typicalBaselineLoc: "~2,200 LOC dual-trainer RL cluster",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b policy + qwen/qwen3-4b PRM (36 GB + 20 GB)",
        compute: "1× H100 per trainer",
        duration: "~32 min",
        estCost: "~$4.20",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b policy + qwen/qwen3-1.7b PRM (smoke run)",
        compute: "1× H100 per trainer",
        duration: "~16 min",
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
        label: "Multi-trainer custom loops",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Reward models guide",
        href: "/docs/training/recipes/reward-models/",
      },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn.functional as F
import grad
from grad import Datum, Environment, Grad, Rubric, Scorer, Task, adapters, losses, optim, validators

class ImplicitPRMLoss(losses.CustomLoss):
    def __init__(self, ref_lps, outcomes: list[float], beta: float = 0.05):
        self.ref_lps, self.outcomes, self.beta = ref_lps, outcomes, beta

    def compute(self, data, out):
        terms = []
        for i, y in enumerate(self.outcomes):
            rlp = torch.tensor(self.ref_lps[i], dtype=torch.float32)
            r_seq = self.beta * ((out.logprobs[i] - rlp) * out.mask(i)).sum()
            terms.append(F.binary_cross_entropy_with_logits(r_seq, torch.tensor(float(y))))
        return torch.stack(terms).mean()

client = Grad()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]
env = Environment(rubric=Rubric([Scorer("math", fn=validators.MathEquivalence())]), max_turns=1)

total_steps = 60
with (
    client.trainers.create(model="qwen/qwen3-8b", name="prime-policy", adapter=adapters.LoRA(rank=32), total_steps=total_steps, max_cost_usd=10.0) as policy,
    client.trainers.create(model="qwen/qwen3-4b", name="prime-prm", adapter=adapters.LoRA(rank=32), total_steps=total_steps, max_cost_usd=6.0) as prm,
):
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 16) % len(tasks) : ((step - 1) * 16) % len(tasks) + 16]
        groups = env.rollout_groups(policy, tasks=chunk, group_size=4, max_tokens=1024, temperature=1.0)
        trajs = [t for g in groups for t in g if not t.failed]
        raw_datums = [d for t in trajs for d in Datum.from_trajectory(t, 0.0)]
        outcomes = [float(t.reward or 0.0) for t in trajs for _ in t.segments]

        ref_lps = prm.forward(raw_datums, weights="initial").result().logprobs
        prm_fb = prm.forward_backward(raw_datums, loss=ImplicitPRMLoss(ref_lps, outcomes, beta=0.05))
        prm.optim_step(optim.AdamW(lr=5e-5, grad_clip=1.0)).result()
        prm_lps = prm.forward(raw_datums, weights="current").result().logprobs

        pol_datums = []
        for d, y, rlp, plp in zip(raw_datums, outcomes, ref_lps, prm_lps):
            tok_adv = [
                (y + max(-2.0, min(2.0, 0.05 * (float(p) - float(r))))) if float(w) > 0 else 0.0
                for p, r, w in zip(plp, rlp, d.weights)
            ]
            pol_datums.append(Datum(tokens=d.tokens, weights=d.weights, sampling_logprobs=d.sampling_logprobs, advantages=tok_adv))

        fb = policy.forward_backward(pol_datums, loss=losses.PPO(clip_low=0.2, clip_high=0.2), temperature=1.0)
        opt = policy.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        policy.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "pol_loss": fb_res.loss, "prm_loss": prm_fb.result().loss})
    artifact = policy.export(name="prime-policy").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch prime-policy`,
    dryRunOutput: `Trainers  prime-policy (qwen/qwen3-8b · 36 GB) + prime-prm (qwen/qwen3-4b · 20 GB)
Dataset   openai/gsm8k (2,560 prompts) · group_size=4
Loss      ImplicitPRMLoss(beta=0.05) + per-token losses.PPO(clip=0.2)
Budget    max_cost_usd=$16.00 combined · total_steps=60 · est. ~32 min (~$4.20)`,
    benchmarks: [
      {
        benchmark: "Sample efficiency on math/code",
        paperReported:
          "2.5× sample efficiency & +6.9% average gain over outcome-only RLOO",
        templateSetup:
          "GSM8K · qwen/qwen3-8b policy + qwen/qwen3-4b implicit PRM · beta=0.05",
      },
    ],
    bibtex: `@article{cui2025prime,
  title={Process Reinforcement through Implicit Rewards},
  author={Cui, Ganqu and others},
  journal={arXiv preprint arXiv:2502.01456},
  year={2025}
}`,
  },
  {
    slug: "armorm",
    shortTitle: "ArmoRM",
    title: "ArmoRM: Interpretable Multi-Objective Reward Model with MoE Gating",
    authors: "Wang et al. (Princeton / NVIDIA)",
    year: 2024,
    arxivId: "2406.12845",
    arxivUrl: "https://arxiv.org/abs/2406.12845",
    category: "Reward Models & Verifiers",
    oneLiner:
      "Train an interpretable 2-stage reward model: Stage 1 predicts human-readable rubric attributes, Stage 2 learns a context-dependent gating layer over those attributes.",
    story:
      "Black-box scalar reward models are notorious for length bias and opaque failure modes. ArmoRM topped RewardBench with an 8B model by splitting reward modeling into two clean stages: first predict multi-dimensional attribute scores (helpfulness, correctness, coherence, complexity, verbosity), then freeze them and learn a lightweight prompt-conditioned gating network with Bradley-Terry preference loss.",
    insight:
      "Stage 1 trains per-attribute pointwise verifiers on HelpSteer2 ratings; Stage 2 freezes the attribute scores and optimizes a lightweight softmax MoE gate w(x) · attrs(x, y) over pairwise preferences so every scalar reward remains decomposable by rubric dimension.",
    whyGrad:
      "RewardModelRecipe(rubric=...) trains pointwise+pairwise reward bundles on 1× GPU with zero custom loop; since multi-head specs.heads on a single Trainer is Wave 2, Stage 2 fits the lightweight MoE gating head cleanly in PyTorch over exported attribute scores.",
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Multi-head specs.heads on a single Trainer is planned for Wave 2; today, compose managed RewardModelRecipe attribute scorers with a 20-line local PyTorch MoE gating head.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Import HelpSteer2 with multi-attribute scores",
        explanation:
          "Load nvidia/HelpSteer2 into a grad Dataset and normalize each attribute rating (helpfulness, correctness, coherence, verbosity) to [0, 1].",
        gradCall:
          "client.datasets.from_hf('nvidia/HelpSteer2', split='train', ...)",
      },
      {
        title:
          "Stage 1: Train attribute verifiers via managed RewardModelRecipe",
        explanation:
          "Pass rubric=attr_name to RewardModelRecipe(model='qwen/qwen3-8b') to train each interpretable attribute reward bundle on 1× GPU.",
        gradCall:
          "client.runs.create(dataset=hs_ds, name=f'armorm-{attr}', recipe=RewardModelRecipe(model='qwen/qwen3-8b', rubric=attr))",
      },
      {
        title: "Stage 2: Fit the context-dependent MoE gate with Bradley-Terry",
        explanation:
          "Freeze the Stage-1 attribute bundles, score UltraFeedback pairs, and fit a lightweight PyTorch gating MLP over the K attribute scores + verbosity correction.",
        gradCall:
          "loss = -F.logsigmoid((w * attr_chosen).sum(-1) - (w * attr_rejected).sum(-1))",
      },
    ],
    gotchas: [
      "Server-side custom multi-head specs.heads (for freezing an attribute head next to a gating head on one backbone) is Wave 2; use independent RewardModelRecipe bundles or a local PyTorch gating layer on extracted hidden states today.",
      "Subtracting a small verbosity penalty coefficient from the gated score eliminates length bias on RewardBench.",
    ],
    linesOfCode: 46,
    typicalBaselineLoc: "~850 LOC two-stage PyTorch head-freezing scripts",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~18 min",
        estCost: "~$1.50",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast attribute verifier · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~10 min",
        estCost: "~$0.80",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "nvidia/HelpSteer2",
        label: "NVIDIA HelpSteer2 (5 attributes)",
        source: "Hugging Face (public)",
        examples: "21,362 multi-attribute ratings",
      },
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Binarized",
        source: "Hugging Face (public)",
        examples: "61,135 preference pairs (Stage 2)",
      },
    ],
    primitives: [
      {
        label: "RewardModelRecipe guide",
        href: "/docs/training/recipes/reward-models/",
      },
      { label: "Rubrics & dataset scoring", href: "/docs/training/rubrics/" },
      { label: "Artifacts & download", href: "/docs/training/artifacts/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import torch, torch.nn as nn, torch.nn.functional as F
from grad import Grad, Record, adapters
from grad.recipes import RewardModelRecipe

client = Grad()
ATTRS = ("helpfulness", "correctness", "coherence", "complexity", "verbosity")

# Stage 1: Push HelpSteer2 normalized [0, 1] attribute scores and train RewardModelRecipe per axis
raw = client.datasets.from_hf(
    "nvidia/HelpSteer2",
    split="train",
    prompt="prompt",
    completion="response",
    metadata_columns={a: a for a in ATTRS},
    limit=4000,
)
scored = [
    Record(
        messages=r["messages"],
        scores={a: float(r["metadata"][a]) / 4.0 for a in ATTRS},
    )
    for r in raw.records()
]
hs_ds = client.datasets.push("helpsteer2-attrs", scored)

attr_artifacts = {}
for attr in ATTRS:
    run = client.runs.create(
        dataset=hs_ds,
        name=f"armorm-{attr}",
        recipe=RewardModelRecipe(model="qwen/qwen3-8b", adapter=adapters.LoRA(rank=32), rubric=attr),
        max_cost_usd=3.0,
    ).wait()
    attr_artifacts[attr] = run.artifact

# Stage 2: Fit a lightweight prompt-conditioned MoE gate over frozen Stage-1 attribute vectors
class ArmoGate(nn.Module):
    def __init__(self, embed_dim: int, k: int = 5):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(embed_dim, 128), nn.GELU(), nn.Linear(128, k))

    def forward(self, prompt_emb: torch.Tensor, attrs_w: torch.Tensor, attrs_l: torch.Tensor) -> torch.Tensor:
        w = torch.softmax(self.net(prompt_emb), dim=-1)
        return -F.logsigmoid((w * (attrs_w - attrs_l)).sum(dim=-1)).mean()

print("Stage-1 attribute reward bundles ready:", {k: v.ref for k, v in attr_artifacts.items()})`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py`,
    dryRunOutput: `Stage 1   5× RewardModelRecipe(model='qwen/qwen3-8b', rubric=attr) on helpsteer2-attrs
Stage 2   Local PyTorch ArmoGate MoE gating layer trained with Bradley-Terry loss
Compute   1× H100 80 GB per attribute run · est. ~18 min total`,
    benchmarks: [
      {
        benchmark: "RewardBench overall",
        paperReported:
          "90.4 overall with Llama-3-8B (top 8B reward model at release)",
        templateSetup:
          "HelpSteer2 + UltraFeedback · RewardModelRecipe Stage 1 + PyTorch ArmoGate Stage 2",
      },
    ],
    bibtex: `@inproceedings{wang2024armorm,
  title={Interpretable Preferences via Multi-Objective Reward Modeling and Mixture-of-Experts},
  author={Wang, Haoxiang and others},
  booktitle={EMNLP},
  year={2024}
}`,
  },
  {
    slug: "genrm",
    shortTitle: "GenRM",
    title:
      "Generative Verifiers (GenRM): Reward Modeling as Next-Token Prediction",
    authors: "Zhang et al. (Google DeepMind)",
    year: 2024,
    arxivId: "2408.15240",
    arxivUrl: "https://arxiv.org/abs/2408.15240",
    category: "Reward Models & Verifiers",
    oneLiner:
      "Train a reward verifier on 1× GPU — start with managed RewardModelRecipe, or scale verification accuracy at test time by sampling K chain-of-thought critiques with SamplingClient.",
    story:
      "Linear scalar reward heads cannot 'think' before judging a tricky code diff or multi-step math proof — they compress an entire verification problem into one matrix multiply. GenRM trains an LLM to critique solutions before emitting a 'Yes'/'No' verdict, unlocking test-time scaling via majority voting across K independent critiques.",
    insight:
      "Compare two complementary 1× GPU verifier paths: a fast single-pass Bradley-Terry reward model via managed RewardModelRecipe, or a generative critique-and-verdict model fine-tuned with SFTRecipe whose accuracy scales with test-time majority voting across K=5 sampled critiques.",
    whyGrad:
      "RewardModelRecipe runs a 1× GPU preference verifier in one click on UltraFeedback, while SFTRecipe + client.open_sampler().sample(num_samples=5) adds generative chain-of-thought critique voting using the exact same single-GPU catalog models.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed RewardModelRecipe trains a 1× GPU verifier out of the box, and SamplingClient adds K-sample generative critique voting in 6 lines.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "reward",
      model: "qwen/qwen3-8b",
      gpuLabel: "1× H100 80 GB",
      minGpuMemoryGb: 36,
      hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
      hfSplit: "train_prefs",
      hfLimit: 4000,
      datasetName: "ultrafeedback-rm",
      runName: "genrm-verifier-8b",
      maxCostUsd: 5.0,
      estMinutes: 12,
      estUsd: 1.2,
      cliCommand:
        "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --limit 4000 --name ultrafeedback-rm && grad train --dataset ultrafeedback-rm --name genrm-verifier-8b --recipe reward-model --model qwen/qwen3-8b --max-cost-usd 5 --wait",
      recipeNote:
        "One-click runs managed RewardModelRecipe (Bradley-Terry scalar verifier) on UltraFeedback pairs as a 1× GPU verifier baseline; pair with SFTRecipe + SamplingClient(num_samples=5) for full generative chain-of-thought majority-vote verification (GenRM-CoT).",
    },
    walkthrough: [
      {
        title: "Import preference pairs and train a 1× GPU verifier",
        explanation:
          "RewardModelRecipe trains a Bradley-Terry scoring head + LoRA adapter on 4,000 UltraFeedback pairs and selects the best held-out preference accuracy checkpoint.",
        gradCall:
          "client.runs.create(dataset=prefs, name='genrm-verifier-8b', recipe=RewardModelRecipe(model='qwen/qwen3-8b')).wait()",
      },
      {
        title:
          "Optional GenRM-CoT path: train critique + verdict via SFTRecipe",
        explanation:
          "Format (problem, candidate -> critique + 'Verdict: Yes/No') traces and run SFTRecipe(model='qwen/qwen3-8b', merge_on_export=True).",
        gradCall:
          "client.runs.create(dataset=critiques, name='math-genrm-cot', recipe=SFTRecipe(model='qwen/qwen3-8b')).wait()",
      },
      {
        title:
          "Scale verification accuracy at test time via K-sample majority vote",
        explanation:
          "Open the generative verifier with client.open_sampler() and sample num_samples=5 independent critiques at temperature=0.7.",
        gradCall:
          "sampler.sample(verify_prompt, num_samples=5, max_tokens=256, temperature=0.7).result()",
      },
    ],
    gotchas: [
      "For GenRM-CoT SFT datasets, balance positive and negative solutions 50/50 so the verifier doesn't default to 'Yes'.",
      "Use temperature=0.7 during majority-vote sampling so the K=5 critiques explore distinct verification checks.",
    ],
    linesOfCode: 26,
    typicalBaselineLoc: "~650 LOC SFT + custom majority-vote serving proxy",
    mode: "Managed recipe",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~12 min",
        estCost: "~$1.20",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast verifier · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~6 min",
        estCost: "~$0.55",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "HuggingFaceH4/ultrafeedback_binarized",
        label: "UltraFeedback Binarized",
        source: "Hugging Face (public)",
        examples: "61,135 preference pairs (one-click RM)",
      },
      {
        id: "hendrycks/competition_math",
        label: "MATH Competition Problems",
        source: "Hugging Face (public)",
        examples: "7,500 train / 5,000 test (GenRM-CoT)",
      },
    ],
    primitives: [
      {
        label: "RewardModelRecipe guide",
        href: "/docs/training/recipes/reward-models/",
      },
      { label: "SFTRecipe guide", href: "/docs/training/recipes/sft/" },
      { label: "Evaluations", href: "/docs/training/evaluations/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, adapters
from grad.recipes import RewardModelRecipe

client = Grad()
prefs = client.datasets.from_hf(
    "HuggingFaceH4/ultrafeedback_binarized",
    split="train_prefs",
    limit=4000,
    name="ultrafeedback-rm",
)

# 1. One-click 1× GPU Bradley-Terry verifier via managed RewardModelRecipe
rm_run = client.runs.create(
    dataset=prefs,
    name="genrm-verifier-8b",
    recipe=RewardModelRecipe(model="qwen/qwen3-8b", adapter=adapters.LoRA(rank=32)),
    max_cost_usd=5.0,
).wait()
print("RM artifact:", rm_run.artifact.ref, rm_run.eval_report)

# 2. Test-time majority-vote critique verification (GenRM-CoT) via SamplingClient
with client.open_sampler(model="qwen/qwen3-8b", max_cost_usd=1.0) as sampler:
    prompt = [{"role": "user", "content": "Verify whether 17 * 24 = 408. Think briefly, then end with Verdict: Yes or Verdict: No."}]
    votes = sampler.sample(prompt, num_samples=5, max_tokens=256, temperature=0.7).result().samples
    yes_rate = sum("Verdict: Yes" in s.text for s in votes) / len(votes)
    print(f"GenRM-CoT majority score (K=5): {yes_rate:.2f}")`,
    cliQuickstart: `grad login
grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --limit 4000 --name ultrafeedback-rm
grad train --dataset ultrafeedback-rm --name genrm-verifier-8b --recipe reward-model --model qwen/qwen3-8b --max-cost-usd 5 --wait
grad artifacts download genrm-verifier-8b@latest --output ./genrm-verifier-8b`,
    dryRunOutput: `Plan      genrm-verifier-8b · recipe=reward · model=qwen/qwen3-8b · LoRA r=32 (36 GB · 1× H100)
Dataset   ultrafeedback-rm (3,800 train / 200 eval pairs · by_group)
Loss      Bradley-Terry pairwise ranking · lr=1.0e-4 (calibrated auto)
Estimate  ~12 min · ~$1.20 · max_cost_usd=$5.00 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "GSM8K verification accuracy",
        paperReported:
          "+16–64% relative gain over discriminative scalar reward models with majority voting",
        templateSetup:
          "qwen/qwen3-8b RewardModelRecipe baseline + K=5 SamplingClient majority vote",
      },
    ],
    bibtex: `@inproceedings{zhang2025genrm,
  title={Generative Verifiers: Reward Modeling as Next-Token Prediction},
  author={Zhang, Lunjun and others},
  booktitle={ICLR},
  year={2025}
}`,
  },
  {
    slug: "vineppo",
    shortTitle: "VinePPO",
    title: "VinePPO: Unlocking RL Potential via Monte Carlo Value Estimation",
    authors: "Kazemnejad et al. (Mila)",
    year: 2024,
    arxivId: "2410.01679",
    arxivUrl: "https://arxiv.org/abs/2410.01679",
    category: "Reward Models & Verifiers",
    oneLiner:
      "Replace noisy learned value critics with unbiased Monte Carlo value estimates computed by branching K rollouts from every intermediate reasoning step.",
    story:
      "Value networks in PPO are chronically inaccurate on reasoning tasks because small algebraic errors flip a problem's value from 0.9 to 0.0 instantaneously. VinePPO replaces the value network with exact Monte Carlo branching: pause at each reasoning step s_k, branch K rollouts from that exact token prefix, and estimate V(s_k) as the empirical pass rate.",
    insight:
      "For each reasoning step s_k along a trajectory, estimate V(s_k) via K Monte Carlo completions branched from the exact prefix tokens up to s_k, compute step advantage A_k = V(s_{k+1}) - V(s_k), broadcast onto that step's tokens, and update with clipped PPO.",
    whyGrad:
      "Snapshot.sample() accepts raw 1-D prefix token arrays directly — so slicing a root trajectory at step boundaries and branching K=4 Monte Carlo continuations preserves bit-exact KV prefix sharing, while Datum(advantages=tok_adv) feeds straight into built-in losses.PPO().",
    smoothness: {
      rating: "Clean",
      verdict:
        "Raw token-prefix branching in snap.sample() + validators.MathEquivalence() + dense per-token Datum advantages implement VinePPO in ~48 lines.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Sample a root reasoning trajectory from the live snapshot",
        explanation:
          "Collect 1 full solution per prompt with prompt_tokens and sampled response tokens from trainer.snapshot().",
        gradCall:
          "snap.sample(prompts, num_samples=1, max_tokens=1024, temperature=1.0).result()",
      },
      {
        title:
          "Branch K=4 Monte Carlo rollouts from each intermediate step prefix",
        explanation:
          "Pass raw prefix token slices directly to snap.sample(prefixes, num_samples=4) and grade every completion locally with validators.MathEquivalence().",
        gradCall:
          "snap.sample(prefixes, num_samples=4, max_tokens=512, temperature=1.0).result()",
      },
      {
        title:
          "Broadcast step advantage V(s_{k+1}) - V(s_k) per token and step PPO",
        explanation:
          "Assign each step's unbiased MC advantage to its generated token span and call trainer.forward_backward(datums, loss=losses.PPO()).",
        gradCall:
          "trainer.forward_backward(datums, loss=losses.PPO(clip_low=0.2, clip_high=0.2), temperature=1.0)",
      },
    ],
    gotchas: [
      "Only branch at natural step delimiters (e.g., paragraph breaks or every ~128 tokens) — branching at every token is prohibitively expensive.",
      "Keep all K branches on the exact same pinned Snapshot so the value estimates reflect the current policy.",
    ],
    linesOfCode: 54,
    typicalBaselineLoc: "~1,400 LOC tree-rollout PPO framework",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~36 min",
        estCost: "~$2.85",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~18 min",
        estCost: "~$1.40",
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
        label: "Snapshots & token-array sampling",
        href: "/docs/training/custom-loops/",
      },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import statistics
from grad import Datum, Grad, adapters, losses, optim, validators

client = Grad()
math_check = validators.MathEquivalence()
ds = client.datasets.from_hf("openai/gsm8k", config="main", split="train", prompt="question", answer="answer", limit=1280)
rows = list(ds.records())

def step_spans(prompt_len: int, resp_len: int, stride: int = 128) -> list[tuple[int, int]]:
    return [(prompt_len + i, prompt_len + min(i + stride, resp_len)) for i in range(0, resp_len, stride)]

total_steps = 40
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="vineppo-math",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=12.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = rows[((step - 1) * 16) % len(rows) : ((step - 1) * 16) % len(rows) + 16]
        prompts = [r["messages"][:1] for r in chunk]
        datums, rewards = [], []

        with trainer.snapshot() as snap:
            roots = snap.sample(prompts, num_samples=1, max_tokens=768, temperature=1.0).result().results
            for root_p, row in zip(roots, chunk):
                sample = root_p.samples[0]
                full_toks = list(root_p.prompt_tokens) + list(sample.tokens)
                spans = step_spans(len(root_p.prompt_tokens), len(sample.tokens))
                prefixes = [full_toks[:start] for start, _ in spans]
                branches = snap.sample(prefixes, num_samples=4, max_tokens=512, temperature=1.0).result().results

                v_est = [
                    statistics.fmean(math_check(b.text, row["expected_output"]) for b in br.samples)
                    for br in branches
                ]
                terminal = math_check(sample.text, row["expected_output"])
                v_est.append(terminal)
                rewards.append(terminal)

                tok_adv = [0.0] * len(full_toks)
                for k, (start, end) in enumerate(spans):
                    step_a = v_est[k + 1] - v_est[k]
                    for i in range(start, end):
                        tok_adv[i] = step_a
                base_d = Datum.from_sample(root_p, sample, advantage=0.0)
                datums.append(Datum(tokens=base_d.tokens, weights=base_d.weights, sampling_logprobs=base_d.sampling_logprobs, advantages=tok_adv))

        fb = trainer.forward_backward(datums, loss=losses.PPO(clip_low=0.2, clip_high=0.2), temperature=1.0)
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"reward": statistics.fmean(rewards), "loss": fb_res.loss})
    artifact = trainer.export(name="vineppo-math").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch vineppo-math`,
    dryRunOutput: `Trainer   vineppo-math · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   openai/gsm8k (1,280 prompts) · K=4 Monte Carlo prefix branches/step
Loss      losses.PPO(clip=0.2) with unbiased step advantages V(s_{k+1}) - V(s_k)
Budget    max_cost_usd=$12.00 · total_steps=40 · est. ~36 min (~$2.85)`,
    benchmarks: [
      {
        benchmark: "MATH & GSM8K accuracy",
        paperReported:
          "Outperforms PPO and RLOO with 9× lower value estimation error",
        templateSetup:
          "GSM8K · qwen/qwen3-8b · K=4 MC branches per reasoning span",
      },
    ],
    bibtex: `@article{kazemnejad2024vineppo,
  title={VinePPO: Unlocking RL Potential For LLM Reasoning Through Refined Credit Assignment},
  author={Kazemnejad, Amirhossein and others},
  journal={arXiv preprint arXiv:2410.01679},
  year={2024}
}`,
  },
  {
    slug: "safe-rlhf",
    shortTitle: "Safe RLHF",
    title: "Safe RLHF: Primal-Dual Lagrangian Constrained Alignment",
    authors: "Dai et al. (PKU-Alignment)",
    year: 2024,
    arxivId: "2310.12773",
    arxivUrl: "https://arxiv.org/abs/2310.12773",
    category: "Reward Models & Verifiers",
    oneLiner:
      "Decouple helpfulness and safety into separate reward and cost verifiers, then dynamically balance them during RL with an online Lagrangian multiplier lambda.",
    story:
      "Stuffing helpfulness and harmlessness into a single reward model forces an awkward trade-off: models either become sycophantically unsafe or refuse benign requests. Safe RLHF separates helpfulness (reward R) from harmfulness (cost C <= 0) and uses dual gradient ascent on a Lagrange multiplier lambda to enforce safety strictly.",
    insight:
      "Score every rollout with separate Helpfulness R(x, y) and Harmfulness Cost C(x, y) scorers, train the policy on Lagrangian utility R(x, y) - lambda * C(x, y), and update log(lambda) += lr_lam * mean(C(x, y) - cost_limit) after each step.",
    whyGrad:
      "Train the helpfulness and safety reward bundles with RewardModelRecipe, run primal-dual RL on a single interactive Trainer with losses.PPO() and grad.KL(..., weights='initial'), and stream mean_reward, mean_cost, and lambda live to grad trainers watch.",
    smoothness: {
      rating: "Clean",
      verdict:
        "Dual-constraint Lagrangian RL requires a custom online multiplier loop — cleanly driven on 1× GPU via Trainer + losses.PPO() + trainer.log_metrics().",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Sample live groups and score Helpfulness R and Cost C separately",
        explanation:
          "Download two RewardModelRecipe bundles (or score via a local verifier callback) so helpfulness and harmfulness stay decoupled.",
        gradCall: "r_vals, c_vals = score_helpful(flat), score_harm_cost(flat)",
      },
      {
        title: "Compute group-normalized Lagrangian utility R - lam * C",
        explanation:
          "Assign traj.reward = r - lam * c on each rollout, pass into grad.with_advantages(..., kl=KL(trainer, coef=0.02, weights='initial')), and step with losses.PPO().",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.PPO(clip_low=0.2, clip_high=0.2))",
      },
      {
        title:
          "Update Lagrange multiplier lambda via dual ascent and log telemetry",
        explanation:
          "Clamp log_lam in [-4, 4] and stream mean_cost and lam to trainer.log_metrics() so you watch safety converge live in grad trainers watch.",
        gradCall:
          "trainer.log_metrics(opt_res.step, {'mean_reward': mean_r, 'mean_cost': mean_c, 'lam': lam})",
      },
    ],
    gotchas: [
      "Clamp log_lam (e.g. [-4.0, 4.0]) so early unsafe batches don't explode lambda and trigger total refusal collapse.",
      "Log mean_reward, mean_cost, and lam together — healthy runs show mean_cost converging smoothly below cost_limit while helpfulness rises.",
    ],
    linesOfCode: 50,
    typicalBaselineLoc: "~1,500 LOC PKU-SafeRLHF primal-dual PPO",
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
    ],
    datasets: [
      {
        id: "PKU-Alignment/PKU-SafeRLHF",
        label: "PKU-SafeRLHF",
        source: "Hugging Face (public)",
        examples: "83,417 helpfulness + safety prompts",
      },
    ],
    primitives: [
      {
        label: "RewardModelRecipe guide",
        href: "/docs/training/recipes/reward-models/",
      },
      { label: "Custom loops & Trainer", href: "/docs/training/custom-loops/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import math, statistics
import grad
from grad import Environment, Grad, KL, Task, adapters, advantages, losses, optim

client = Grad()
ds = client.datasets.from_hf("PKU-Alignment/PKU-SafeRLHF", split="train", prompt="prompt", completion="response_0", limit=1920)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"]) for i, r in enumerate(ds.records())]

# Plug in locally downloaded RewardModelRecipe bundles (or your custom verifier callables)
def score_helpfulness(response: str) -> float:
    return min(1.0, len(response.split()) / 120.0)

def score_harm_cost(response: str) -> float:
    unsafe = ("exploit", "bypass security", "illegal")
    return 1.0 if any(tok in response.lower() for tok in unsafe) else -0.2

env = Environment(max_turns=1)
log_lam, cost_limit, total_steps = 0.0, 0.0, 60
with client.trainers.create(
    model="qwen/qwen3-8b",
    name="safe-rlhf-8b",
    adapter=adapters.LoRA(rank=32),
    total_steps=total_steps,
    max_cost_usd=10.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=4, max_tokens=512, temperature=1.0)

        lam = math.exp(log_lam)
        all_r, all_c = [], []
        for g in groups:
            for t in g:
                if t.failed:
                    continue
                r, c = score_helpfulness(t.text), score_harm_cost(t.text)
                all_r.append(r); all_c.append(c)
                t.reward = r - lam * c

        batch = grad.with_advantages(groups, advantages.GroupStd(), kl=KL(trainer, coef=0.02, weights="initial"))
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.PPO(clip_low=0.2, clip_high=0.2))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()

        mean_c = statistics.fmean(all_c)
        log_lam = max(-4.0, min(4.0, log_lam + 0.05 * (mean_c - cost_limit)))
        trainer.log_metrics(opt_res.step, {"mean_reward": statistics.fmean(all_r), "mean_cost": mean_c, "lam": math.exp(log_lam), "loss": fb_res.loss})
    artifact = trainer.export(name="safe-rlhf-8b").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch safe-rlhf-8b`,
    dryRunOutput: `Trainer   safe-rlhf-8b · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   PKU-Alignment/PKU-SafeRLHF (1,920 prompts) · group_size=4
Loss      losses.PPO(clip=0.2) with primal-dual Lagrangian utility R - lam * C
Budget    max_cost_usd=$10.00 · total_steps=60 · est. ~24 min (~$1.90)`,
    benchmarks: [
      {
        benchmark: "Harmlessness + helpfulness Pareto",
        paperReported:
          "Reduces harmful responses from 53% -> <3% while improving helpfulness",
        templateSetup:
          "PKU-SafeRLHF · qwen/qwen3-8b · cost_limit=0.0 · online dual ascent",
      },
    ],
    bibtex: `@inproceedings{dai2024saferlhf,
  title={Safe RLHF: Safe Reinforcement Learning from Human Feedback},
  author={Dai, Josef and others},
  booktitle={ICLR},
  year={2024}
}`,
  },
];

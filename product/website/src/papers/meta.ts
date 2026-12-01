import type { PaperComputeTier } from "./types";

export type PaperMeta = {
  slug: string;
  shortTitle: string;
  year: number;
  oneLiner: string;
  linesOfCode: number;
  computeTier: PaperComputeTier;
};

/* Lightweight metadata manifest so src/metadata.ts stays synchronous without
   pulling the ~350 KB full paper catalog into non-paper client routes.
   papers.test.ts asserts this list stays in exact lockstep with src/papers. */
export const paperMeta: readonly PaperMeta[] = [
  {
    slug: "grpo",
    shortTitle: "GRPO",
    year: 2024,
    oneLiner:
      "Drop the giant PPO value critic completely — sample a group of G completions per prompt and normalize rewards against the group mean and standard deviation.",
    linesOfCode: 32,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "dapo",
    shortTitle: "DAPO",
    year: 2025,
    oneLiner:
      "Fix GRPO's entropy collapse and noisy gradients with asymmetric Clip-Higher (0.28), dynamic zero-variance sampling, and soft overlong reward shaping.",
    linesOfCode: 42,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "dr-grpo",
    shortTitle: "Dr. GRPO",
    year: 2025,
    oneLiner:
      "Remove two hidden biases in GRPO — response-length normalization and std-division — so models stop bloating wrong answers to dilute negative gradients.",
    linesOfCode: 47,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "gspo",
    shortTitle: "GSPO",
    year: 2025,
    oneLiner:
      "Replace noisy per-token importance ratios with a sequence-level geometric mean ratio so MoE models and long multi-turn RL runs stop diverging.",
    linesOfCode: 47,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "cispo",
    shortTitle: "CISPO",
    year: 2025,
    oneLiner:
      "Clip the importance weight with stop-gradient instead of zeroing out the policy gradient — keeping rare 'Aha!' reflection tokens alive while overlapping rollouts with training.",
    linesOfCode: 41,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "rloo",
    shortTitle: "RLOO",
    year: 2024,
    oneLiner:
      "When group size is small (K=2 or K=4), use the unbiased leave-one-out baseline instead of noisy group standard deviation.",
    linesOfCode: 31,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "reinforce-plus-plus",
    shortTitle: "REINFORCE++",
    year: 2025,
    oneLiner:
      "Stabilize critic-free RL even at group_size=1 by shaping per-token KL rewards and whitening advantages globally across the whole batch.",
    linesOfCode: 53,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "vapo",
    shortTitle: "VAPO",
    year: 2025,
    oneLiner:
      "Stabilize long-CoT reasoning RL with asymmetric Clip-Higher (0.20 / 0.28), length-adaptive discounted credit assignment, and positive-example NLL anchoring.",
    linesOfCode: 52,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "dpo",
    shortTitle: "DPO",
    year: 2023,
    oneLiner:
      "Turn RLHF into a single supervised binary cross-entropy pass over (chosen, rejected) pairs — no reward model and no RL sampling loop.",
    linesOfCode: 19,
    computeTier: "One-click 1× GPU",
  },
  {
    slug: "simpo",
    shortTitle: "SimPO",
    year: 2024,
    oneLiner:
      "Eliminate the frozen reference model altogether by using length-normalized average log-probability plus a target margin gamma.",
    linesOfCode: 40,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "orpo",
    shortTitle: "ORPO",
    year: 2024,
    oneLiner:
      "Collapse SFT and preference alignment into a single stage by adding a log-odds ratio penalty directly onto standard cross-entropy loss.",
    linesOfCode: 43,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "kto",
    shortTitle: "KTO",
    year: 2024,
    oneLiner:
      "Align models directly from real-world unpaired thumbs-up / thumbs-down production feedback using prospect-theoretic loss aversion.",
    linesOfCode: 51,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "ipo",
    shortTitle: "IPO",
    year: 2023,
    oneLiner:
      "Replace DPO's unbounded logsigmoid with a squared hinge target 1/(2*tau) so deterministic preferences never cause the policy to overfit and collapse KL.",
    linesOfCode: 41,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "online-dpo",
    shortTitle: "Online DPO",
    year: 2024,
    oneLiner:
      "Close the distribution gap between offline DPO and RLHF by sampling fresh pairs from the live policy every step and ranking them online.",
    linesOfCode: 51,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "spin",
    shortTitle: "SPIN",
    year: 2024,
    oneLiner:
      "Keep improving past SFT using only your original gold dataset — pit the model against its own previous-iteration generations as synthetic negatives.",
    linesOfCode: 45,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "sdft",
    shortTitle: "SDFT",
    year: 2026,
    oneLiner:
      "Learn new skills from demonstrations without catastrophic forgetting by using the same model's frozen initial weights conditioned on an in-context golden demo as teacher.",
    linesOfCode: 26,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "cartridges",
    shortTitle: "Cartridges",
    year: 2025,
    oneLiner:
      "Compress a static multi-thousand-token corpus into 256 trainable prefix tokens on a frozen base model and hot-swap cartridges per document set.",
    linesOfCode: 16,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "gkd",
    shortTitle: "GKD",
    year: 2024,
    oneLiner:
      "Fix exposure bias in model distillation by training the student on its own generated rollouts using generalized Jensen-Shannon divergence against a larger teacher.",
    linesOfCode: 26,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "minillm",
    shortTitle: "MiniLLM",
    year: 2024,
    oneLiner:
      "Stop small students from smearing probability mass over hallucinated tails — minimize reverse KL on-policy so the student locks onto the teacher's sharpest modes.",
    linesOfCode: 25,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "distillm",
    shortTitle: "DistiLLM",
    year: 2024,
    oneLiner:
      "Cut on-policy distillation wall-clock time 2×–4× by pairing a bounded skew/JSD divergence with a rolling off-policy trajectory replay buffer.",
    linesOfCode: 29,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "llmlingua-2",
    shortTitle: "LLMLingua-2",
    year: 2024,
    oneLiner:
      "Distill verbose context-compression behavior into a tiny, ultra-fast model so long prompts shrink 2×–5× before hitting an expensive frontier LLM.",
    linesOfCode: 24,
    computeTier: "Research reference",
  },
  {
    slug: "math-shepherd",
    shortTitle: "Math-Shepherd",
    year: 2024,
    oneLiner:
      "Auto-label every intermediate reasoning step via Monte Carlo rollouts — zero human step annotators — and train a token-level Process Reward Model for Best-of-N verification.",
    linesOfCode: 47,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "prime",
    shortTitle: "PRIME",
    year: 2025,
    oneLiner:
      "Train an online Implicit Process Reward Model from outcome labels alone — getting dense per-token credit assignment during RL with zero step annotations.",
    linesOfCode: 51,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "armorm",
    shortTitle: "ArmoRM",
    year: 2024,
    oneLiner:
      "Train an interpretable 2-stage reward model: Stage 1 predicts human-readable rubric attributes, Stage 2 learns a context-dependent gating layer over those attributes.",
    linesOfCode: 46,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "genrm",
    shortTitle: "GenRM",
    year: 2024,
    oneLiner:
      "Train a reward verifier on 1× GPU — start with managed RewardModelRecipe, or scale verification accuracy at test time by sampling K chain-of-thought critiques with SamplingClient.",
    linesOfCode: 26,
    computeTier: "One-click 1× GPU",
  },
  {
    slug: "vineppo",
    shortTitle: "VinePPO",
    year: 2024,
    oneLiner:
      "Replace noisy learned value critics with unbiased Monte Carlo value estimates computed by branching K rollouts from every intermediate reasoning step.",
    linesOfCode: 54,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "safe-rlhf",
    shortTitle: "Safe RLHF",
    year: 2024,
    oneLiner:
      "Decouple helpfulness and safety into separate reward and cost verifiers, then dynamically balance them during RL with an online Lagrangian multiplier lambda.",
    linesOfCode: 50,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "search-r1",
    shortTitle: "Search-R1",
    year: 2025,
    oneLiner:
      "Teach an LLM when to stop thinking, issue multi-hop search queries, and synthesize live retrieved passages using outcome-only RL with strict retrieved-token masking.",
    linesOfCode: 44,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "score",
    shortTitle: "SCoRe",
    year: 2024,
    oneLiner:
      "Train genuine intrinsic self-correction without sandbagging Turn 1 by applying turn-dependent KL penalties and a Turn-2 progress bonus across two-turn RL rollouts.",
    linesOfCode: 68,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "absolute-zero",
    shortTitle: "Absolute Zero",
    year: 2025,
    oneLiner:
      "Bootstrap coding and math reasoning from zero human data by having one policy play both Task Proposer and Solver against an isolated Python sandbox.",
    linesOfCode: 58,
    computeTier: "1× GPU · Sandbox + Trainer",
  },
  {
    slug: "archer",
    shortTitle: "ArCHer",
    year: 2024,
    oneLiner:
      "Make multi-turn agent RL far more sample-efficient by separating utterance-level credit assignment from token-level policy updates across isolated sandbox episodes.",
    linesOfCode: 53,
    computeTier: "1× GPU · Sandbox + Trainer",
  },
  {
    slug: "toolformer",
    shortTitle: "Toolformer",
    year: 2023,
    oneLiner:
      "Bootstrap API-calling skills from raw unlabeled text by executing model-proposed tool calls and keeping only calls that lower perplexity on future tokens.",
    linesOfCode: 51,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "spiral",
    shortTitle: "SPIRAL",
    year: 2025,
    oneLiner:
      "Train multi-turn strategic reasoning with zero external labels by pitting a model against itself in zero-sum games (Kuhn Poker, Tic-Tac-Toe) using Role-Conditioned Advantage Estimation.",
    linesOfCode: 50,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "routellm",
    shortTitle: "RouteLLM",
    year: 2024,
    oneLiner:
      "Train a calibrated small-LLM router from preference traces that offloads easy prompts to cheap models while holding a strict quality SLA.",
    linesOfCode: 19,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "s1",
    shortTitle: "s1",
    year: 2025,
    oneLiner:
      "Unlock predictable test-time scaling with SFT on just 1,000 curated traces plus deterministic 'Wait'-token budget forcing at inference time.",
    linesOfCode: 31,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "eagle-3",
    shortTitle: "EAGLE-3",
    year: 2025,
    oneLiner:
      "Fuse low-, mid-, and high-layer target hidden states into a 1-layer speculative draft head trained with top-k logit distillation for lossless 3×–6× decoding speedups.",
    linesOfCode: 19,
    computeTier: "Research reference",
  },
  {
    slug: "medusa",
    shortTitle: "Medusa",
    year: 2024,
    oneLiner:
      "Attach K parallel token-level decoding heads onto a frozen LLM backbone so a single forward pass proposes tokens t+2, t+3, and t+4 with zero separate draft model.",
    linesOfCode: 24,
    computeTier: "Research reference",
  },
  {
    slug: "repe",
    shortTitle: "RepE",
    year: 2023,
    oneLiner:
      "Steer high-level behaviors like honesty or conciseness cleanly without collecting massive preference datasets.",
    linesOfCode: 27,
    computeTier: "Research reference",
  },
  {
    slug: "kimi-k1-5",
    shortTitle: "Kimi k1.5",
    year: 2025,
    oneLiner:
      "Curb chain-of-thought overthinking and handle slightly stale async rollouts cleanly using Kimi's group-relative length reward and built-in CISPO.",
    linesOfCode: 37,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "dora",
    shortTitle: "DoRA",
    year: 2024,
    oneLiner:
      "Decouple weight magnitude from low-rank directional updates to close the accuracy gap between LoRA and full fine-tuning with zero inference overhead.",
    linesOfCode: 24,
    computeTier: "Research reference",
  },
  {
    slug: "lora-plus",
    shortTitle: "LoRA+",
    year: 2024,
    oneLiner:
      "Analyze muP width-scaling of LoRA learning rates — using lr_B = 16× lr_A in custom PyTorch optimizers or calibrated per-width auto LRs on grad.",
    linesOfCode: 27,
    computeTier: "Research reference",
  },
  {
    slug: "loreft",
    shortTitle: "LoReFT",
    year: 2024,
    oneLiner:
      "Freeze 100% of model weights and learn tiny low-rank orthogonal interventions directly on residual-stream activations — matching LoRA with 15×–65× fewer parameters.",
    linesOfCode: 22,
    computeTier: "Research reference",
  },
  {
    slug: "ties-merging",
    shortTitle: "TIES-Merging",
    year: 2023,
    oneLiner:
      "Merge multiple fine-tuned specialist LoRA artifacts into one multi-skill adapter with zero training GPUs by trimming noisy deltas and electing consensus signs.",
    linesOfCode: 34,
    computeTier: "Research reference",
  },
  {
    slug: "rmu",
    shortTitle: "RMU",
    year: 2024,
    oneLiner:
      "Erase hazardous dual-use capabilities while preserving general utility — anchoring retain behavior to frozen initial weights while suppressing forget recall.",
    linesOfCode: 32,
    computeTier: "Research reference",
  },
  {
    slug: "npo",
    shortTitle: "NPO",
    year: 2024,
    oneLiner:
      "Replace explosive gradient ascent with the negative-only branch of DPO so unlearning gradients automatically dampen once target facts are forgotten.",
    linesOfCode: 34,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "matryoshka-colbert",
    shortTitle: "Matryoshka + ColBERT",
    year: 2022,
    oneLiner:
      "Train one long-context retriever with nested Matryoshka dimensions (64/128/256/512/768d) for fast coarse ANN recall and full-dimension precision.",
    linesOfCode: 22,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "bge-m3",
    shortTitle: "BGE-M3",
    year: 2024,
    oneLiner:
      "Fine-tune the built-in 8,192-token multilingual BGE-M3 encoder with multi-granularity Matryoshka dimensions and iterative hard-negative continued training.",
    linesOfCode: 24,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "setfit",
    shortTitle: "SetFit",
    year: 2022,
    oneLiner:
      "Rival much larger LLMs on text classification from just 8 labeled examples per class by fine-tuning a compact encoder with contrastive pairs, then fitting a logistic head in milliseconds.",
    linesOfCode: 28,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "sayself",
    shortTitle: "SaySelf",
    year: 2024,
    oneLiner:
      "Eliminate LLM overconfidence by training the model with a strictly proper Brier-score RL reward so its stated confidence matches its true empirical accuracy.",
    linesOfCode: 28,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "vlm-grpo",
    shortTitle: "Visual-RFT / VLM GRPO",
    year: 2025,
    oneLiner:
      "Extend GRPO to built-in Vision-Language Models using content-addressed MediaObject uploads and verifiable IoU rewards — boosting few-shot visual grounding from tiny labeled sets.",
    linesOfCode: 33,
    computeTier: "1× GPU · Interactive Trainer",
  },
];

import type { PaperCategory, PaperComputeTier } from "./types";

export type PaperMeta = {
  slug: string;
  shortTitle: string;
  /** What the short title stands for, for a line under it. Not in the
   *  guides: the nav and lists need it, the guide pages do not. */
  expandedName: string;
  category: PaperCategory;
  year: number;
  oneLiner: string;
  linesOfCode: number;
  computeTier: PaperComputeTier;
};

export const paperMeta: readonly PaperMeta[] = [
  {
    slug: "grpo",
    category: "Reinforcement Learning",
    shortTitle: "GRPO",
    expandedName: "Group Relative Policy Optimization",
    year: 2024,
    oneLiner:
      "Drop the giant PPO value critic completely — sample a group of G completions per prompt and normalize rewards against the group mean and standard deviation.",
    linesOfCode: 18,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "dapo",
    category: "Reinforcement Learning",
    shortTitle: "DAPO",
    expandedName: "Decoupled Clip and Dynamic Sampling Policy Optimization",
    year: 2025,
    oneLiner:
      "Fix GRPO's entropy collapse and noisy gradients with asymmetric Clip-Higher (0.28), dynamic zero-variance sampling, and soft overlong reward shaping.",
    linesOfCode: 39,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "dr-grpo",
    category: "Reinforcement Learning",
    shortTitle: "Dr. GRPO",
    expandedName: "GRPO Done Right",
    year: 2025,
    oneLiner:
      "Remove two hidden biases in GRPO — response-length normalization and std-division — so models stop bloating wrong answers to dilute negative gradients.",
    linesOfCode: 18,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "gspo",
    category: "Reinforcement Learning",
    shortTitle: "GSPO",
    expandedName: "Group Sequence Policy Optimization",
    year: 2025,
    oneLiner:
      "Replace noisy per-token importance ratios with a sequence-level geometric mean ratio so MoE models and long multi-turn RL runs stop diverging.",
    linesOfCode: 47,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "cispo",
    category: "Reinforcement Learning",
    shortTitle: "CISPO",
    expandedName: "Clipped IS-weight Policy Optimization",
    year: 2025,
    oneLiner:
      "Clip the importance weight with stop-gradient instead of zeroing out the policy gradient — keeping rare 'Aha!' reflection tokens alive while overlapping rollouts with training.",
    linesOfCode: 41,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "rloo",
    category: "Reinforcement Learning",
    shortTitle: "RLOO",
    expandedName: "REINFORCE Leave-One-Out",
    year: 2024,
    oneLiner:
      "When group size is small (K=2 or K=4), use the unbiased leave-one-out baseline instead of noisy group standard deviation.",
    linesOfCode: 18,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "vapo",
    category: "Reinforcement Learning",
    shortTitle: "VAPO",
    expandedName: "Value-based Augmented Proximal Policy Optimization",
    year: 2025,
    oneLiner:
      "Stabilize long-CoT reasoning RL with asymmetric Clip-Higher (0.20 / 0.28), length-adaptive discounted credit assignment, and positive-example NLL anchoring.",
    linesOfCode: 52,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "gkd",
    category: "Distillation",
    shortTitle: "GKD",
    expandedName: "Generalized Knowledge Distillation",
    year: 2024,
    oneLiner:
      "Fix exposure bias in model distillation by training the student on its own generated rollouts using generalized Jensen-Shannon divergence against a larger teacher.",
    linesOfCode: 26,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "minillm",
    category: "Distillation",
    shortTitle: "MiniLLM",
    expandedName: "Knowledge Distillation with Reverse KL",
    year: 2024,
    oneLiner:
      "Stop small students from smearing probability mass over hallucinated tails — minimize reverse KL on-policy so the student locks onto the teacher's sharpest modes.",
    linesOfCode: 25,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "s1",
    category: "Inference-time reasoning",
    shortTitle: "s1",
    expandedName: "Simple Test-Time Scaling",
    year: 2025,
    oneLiner:
      "Unlock predictable test-time scaling with SFT on just 1,000 curated traces plus deterministic 'Wait'-token budget forcing at inference time.",
    linesOfCode: 31,
    computeTier: "1× GPU · Managed CLI",
  },
];

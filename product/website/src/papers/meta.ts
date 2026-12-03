import type { PaperComputeTier } from "./types";

export type PaperMeta = {
  slug: string;
  shortTitle: string;
  year: number;
  oneLiner: string;
  linesOfCode: number;
  computeTier: PaperComputeTier;
};

export const paperMeta: readonly PaperMeta[] = [
  {
    slug: "grpo",
    shortTitle: "GRPO",
    year: 2024,
    oneLiner:
      "Drop the giant PPO value critic completely — sample a group of G completions per prompt and normalize rewards against the group mean and standard deviation.",
    linesOfCode: 18,
    computeTier: "1× GPU · Managed CLI",
  },
  {
    slug: "dapo",
    shortTitle: "DAPO",
    year: 2025,
    oneLiner:
      "Fix GRPO's entropy collapse and noisy gradients with asymmetric Clip-Higher (0.28), dynamic zero-variance sampling, and soft overlong reward shaping.",
    linesOfCode: 39,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "dr-grpo",
    shortTitle: "Dr. GRPO",
    year: 2025,
    oneLiner:
      "Remove two hidden biases in GRPO — response-length normalization and std-division — so models stop bloating wrong answers to dilute negative gradients.",
    linesOfCode: 18,
    computeTier: "1× GPU · Managed CLI",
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
    linesOfCode: 18,
    computeTier: "1× GPU · Managed CLI",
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
    slug: "s1",
    shortTitle: "s1",
    year: 2025,
    oneLiner:
      "Unlock predictable test-time scaling with SFT on just 1,000 curated traces plus deterministic 'Wait'-token budget forcing at inference time.",
    linesOfCode: 31,
    computeTier: "1× GPU · Managed CLI",
  },
];

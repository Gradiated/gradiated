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
      "Start here when answers to the same question earn different rewards. The model compares each answer with the group and reinforces the better ones, without needing a separate critic.",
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
      "Too many questions produce all wins or all losses, or the model keeps repeating the same answer. DAPO resamples to find groups with mixed outcomes and gives promising rare tokens more room to gain probability.",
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
      "Wrong answers keep getting longer. GRPO spreads a long mistake’s penalty over more tokens. Dr. GRPO removes that length discount, so each token in a long wrong answer still gets its share of the penalty.",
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
      "You reuse answers, but token probabilities jump around, especially with mixture-of-experts routing. GSPO measures how much the whole answer’s probability has shifted, accounts for its length, and makes one clipping decision for the answer.",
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
      "Suppose the model says “wait,” checks its work, and gets the answer right. After one training update, “wait” becomes much more likely. If you reuse that answer, GRPO can stop reinforcing “wait” because its probability already jumped. CISPO keeps reinforcing it, with a cap on how much it counts.",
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
      "You care how much one answer beats another. Each answer is compared with the others’ mean reward. With two answers to the same prompt, a 9–2 pair carries more weight than a 9–8 near tie.",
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
      "Some answers take three steps and others take thirty, but you only find out at the end whether they’re right. VAPO trains a critic to estimate how promising each partial answer looks. For longer answers, it lets the final result carry further back, so earlier steps can learn from the outcome.",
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

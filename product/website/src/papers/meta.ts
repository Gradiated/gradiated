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
      "Start here when answers to the same question earn different rewards. GRPO reinforces above-average answers without needing a separate critic.",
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
      "Too many questions produce all wins or all losses. DAPO samples for mixed outcomes and gives promising rare tokens more room to gain probability.",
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
      "Wrong answers keep getting longer. Dr. GRPO removes the length discount that gives each token in a long mistake a weaker penalty.",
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
      "Token probabilities jump around when you reuse answers, especially with mixture-of-experts routing. GSPO makes one length-adjusted clipping decision for the whole answer.",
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
      "The model says “wait,” checks its work, and gets the answer right. If you reuse that answer, CISPO can still reinforce “wait” after GRPO’s clipping would stop it, with a cap on how much it counts.",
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
      "You care how much one answer beats another. RLOO compares each answer with the others’ average reward, so a 9–2 pair counts more than a 9–8 near tie.",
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
      "Some answers take three steps, others thirty, and only the result gets scored. VAPO uses a critic to estimate progress and carries feedback further back on longer answers.",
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
      "The student writes its own answer. At each step, it learns from the teacher’s next-token predictions.",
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
      "The student samples its own answers. Reverse KL penalizes those it favors more than the teacher does.",
    linesOfCode: 25,
    computeTier: "1× GPU · Interactive Trainer",
  },
  {
    slug: "sdft",
    category: "Distillation",
    shortTitle: "SDFT",
    expandedName: "Self-Distillation Fine-Tuning",
    year: 2026,
    oneLiner:
      "The model does better with a worked example. SDFT uses that advantage to teach it to answer on its own.",
    linesOfCode: 26,
    computeTier: "1× GPU · Interactive Trainer",
  },
];

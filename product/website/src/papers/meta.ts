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
      "Generate several answers to the same question and reinforce the ones that score above the group average.",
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
      "DAPO trains on questions with mixed outcomes and gives promising rare tokens more room to gain probability.",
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
      "Dr. GRPO keeps long mistakes from getting a lighter penalty per token.",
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
      "GSPO makes one clipping decision for the whole answer when individual token probabilities are noisy.",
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
      "CISPO lets useful tokens keep contributing when GRPO would stop reinforcing them.",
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
      "RLOO measures how much each answer beats or trails the average of the other answers to the same question.",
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
      "VAPO uses a critic to estimate how likely a partial solution is to end in a correct answer.",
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
      "The student writes its own answer and learns what the teacher would predict next at each step.",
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
      "MiniLLM uses reverse KL to discourage answers the student favors much more than its teacher does.",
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
      "SDFT helps a model learn to answer on its own by using a version of itself that sees a worked example as its teacher.",
    linesOfCode: 26,
    computeTier: "1× GPU · Interactive Trainer",
  },
];

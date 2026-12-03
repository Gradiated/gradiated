export const grpoFamily = new Map([
  [
    "grpo",
    {
      useWhen:
        "You’re establishing a baseline and completions for the same prompt regularly earn different rewards.",
      reason:
        "A baseline computed from the group gives an advantage without a learned critic. With binary rewards, groups that all pass or all fail yield zero reward-based advantage.",
    },
  ],
  [
    "dr-grpo",
    {
      useWhen:
        "Incorrect answers keep getting longer while held-out accuracy stalls.",
      reason:
        "A fixed denominator removes the per-response length divisor that weakens the per-token penalty in longer wrong answers. Dr. GRPO also drops within-group reward standard-deviation scaling.",
    },
  ],
  [
    "dapo",
    {
      useWhen:
        "Many groups are all correct or all wrong, leaving few prompts with a reward-based update.",
      reason:
        "Dynamic sampling draws more groups to fill each update batch with mixed outcomes. This increases the number of informative groups per update and can cost extra rollouts.",
    },
  ],
  [
    "cispo",
    {
      useWhen:
        "Many tokens in long responses lose their gradient because their probability ratios hit the clipping boundary.",
      reason:
        "CISPO clips the importance weight and keeps the token’s gradient contribution at that capped weight.",
    },
  ],
]);

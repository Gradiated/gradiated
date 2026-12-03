export const grpoFamily = new Map([
  [
    "grpo",
    {
      useWhen: {
        before: "Start here when repeated answers to the ",
        signal: "same prompt",
        after: " often earn different rewards.",
      },
      reason:
        "It learns from within-prompt differences without a critic. Check the fraction of mixed-reward groups. Even 50% overall accuracy can hide zero reward signal if every prompt is always right or always wrong.",
    },
  ],
  [
    "dr-grpo",
    {
      useWhen: {
        before: "",
        signal: "Wrong answers keep getting longer.",
        after: " Track correct and incorrect lengths separately to spot this.",
      },
      reason:
        "Removing per-answer length normalization stops long mistakes from receiving a weaker penalty per token. Removing per-prompt reward scaling also prevents small reward spreads from amplifying updates.",
    },
  ],
  [
    "dapo",
    {
      useWhen: {
        before: "Many prompt groups are ",
        signal: "all right or all wrong",
        after: ", or token entropy falls early in long-reasoning training.",
      },
      reason:
        "Dynamic sampling refills the batch with mixed groups. A higher upper clipping bound gives promising rare tokens more room to gain probability. Count the extra generations when comparing cost.",
    },
  ],
  [
    "cispo",
    {
      useWhen: {
        before: "When reusing rollouts, ",
        signal: "clipping repeatedly silences rare tokens",
        after: " in successful answers, such as a self-correction.",
      },
      reason:
        "It caps each token’s importance weight while preserving its gradient. A rewarded token can keep learning even after its probability ratio crosses the cap.",
    },
  ],
]);

export const grpoComparison = new Map([
  ...grpoFamily,
  [
    "gspo",
    {
      useWhen: {
        before: "Whole answers receive one score, but ",
        signal: "token-level probability ratios are noisy",
        after: ", especially with mixture-of-experts routing.",
      },
      reason:
        "It computes one length-normalized ratio per answer and clips at that level. All tokens in the answer share the clipping decision.",
    },
  ],
  [
    "rloo",
    {
      useWhen: {
        before: "You can afford ",
        signal: "two completions per prompt",
        after: " and the size of the reward gap is meaningful.",
      },
      reason:
        "Each answer supplies the other’s baseline. With two samples, the update scales directly with their score difference, so a near tie produces a small update.",
    },
  ],
]);

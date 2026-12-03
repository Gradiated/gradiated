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
        "It learns from within-prompt differences without a critic. Check the fraction of mixed-reward groups. With a binary correctness reward, even 50% overall accuracy gives zero reward advantage if every sampled group is all correct or all wrong.",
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
        after:
          ", or policy entropy drops rapidly and samples for the same prompt become nearly identical.",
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
        "CISPO caps the weight on each token’s gradient. In a response with above-average reward, a token still contributes to the update when its probability ratio exceeds the cap.",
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
        "Each answer’s baseline is the mean reward of the other answers to that prompt. With two completions, their reward gap weights the pair’s gradient, so near ties carry little weight.",
    },
  ],
]);

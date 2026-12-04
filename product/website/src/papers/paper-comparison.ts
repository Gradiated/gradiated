export const paperComparison = new Map([
  [
    "grpo",
    {
      useWhen: {
        before: "Start here when repeated answers to the ",
        signal: "same prompt",
        after: " often earn different rewards.",
      },
      reason: {
        before: "It learns from ",
        mechanism: "within-prompt differences",
        after:
          " without a critic. Check the fraction of mixed-reward groups. With a binary correctness reward, even 50% overall accuracy gives zero reward advantage if every sampled group is all correct or all wrong.",
      },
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
      reason: {
        before: "",
        mechanism: "Removing per-answer length normalization",
        after:
          " stops long mistakes from receiving a weaker penalty per token. Removing per-prompt reward scaling also prevents small reward spreads from amplifying updates.",
      },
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
      reason: {
        before: "Dynamic sampling ",
        mechanism: "refills the batch with mixed groups",
        after:
          ". A higher upper clipping bound gives promising rare tokens more room to gain probability. Count the extra generations when comparing cost.",
      },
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
      reason: {
        before: "CISPO ",
        mechanism: "caps the weight on each token’s gradient",
        after:
          ". In a response with above-average reward, a token still contributes to the update when its probability ratio exceeds the cap.",
      },
    },
  ],
  [
    "gspo",
    {
      useWhen: {
        before: "Whole answers receive one score, but ",
        signal: "token-level probability ratios are noisy",
        after: ", especially with mixture-of-experts routing.",
      },
      reason: {
        before: "It computes ",
        mechanism: "one length-normalized ratio per answer",
        after:
          " and clips at that level. All tokens in the answer share the clipping decision.",
      },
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
      reason: {
        before: "Each answer’s baseline is the ",
        mechanism: "mean reward of the other answers",
        after:
          " to that prompt. With two completions, their reward gap weights the pair’s gradient, so near ties carry little weight.",
      },
    },
  ],
  [
    "vapo",
    {
      useWhen: {
        before: "",
        signal: "Reasoning traces vary widely in length",
        after: " and you only get a reward at the end.",
      },
      reason: {
        before:
          "A critic estimates how promising each partial answer is. VAPO ",
        mechanism: "carries feedback further back on longer answers",
        after: " so early reasoning steps can learn from the outcome.",
      },
    },
  ],
  [
    "gkd",
    {
      useWhen: {
        before: "The student follows the teacher’s examples but ",
        signal: "goes off track when writing on its own",
        after: ".",
      },
      reason: {
        before: "The teacher gives ",
        mechanism: "next-token predictions on the student’s own answers",
        after:
          ". Even after a mistake, the student can learn what the teacher would do next.",
      },
    },
  ],
  [
    "minillm",
    {
      useWhen: {
        before: "The student ",
        signal: "confidently produces answers its teacher considers unlikely",
        after: ".",
      },
      reason: {
        before: "",
        mechanism:
          "Reverse KL weights choices by how often the student makes them",
        after:
          ". A frequent answer that the teacher would rarely give receives a larger penalty.",
      },
    },
  ],
  [
    "sdft",
    {
      useWhen: {
        before: "You have ",
        signal: "demonstrations of a new skill",
        after: " and want to preserve skills the model already has.",
      },
      reason: {
        before: "",
        mechanism: "Only the teacher sees the worked example.",
        after:
          " Its next-token predictions guide the student as it practices answering unaided.",
      },
    },
  ],
]);

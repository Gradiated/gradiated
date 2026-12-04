export const paperComparison = new Map([
  [
    "grpo",
    {
      summaryEmphasis: "above the group average",
      useWhen: [
        {
          before: "You can generate and score ",
          emphasis: "several answers per question",
          after: ".",
        },
        {
          before: "Scores vary ",
          emphasis: "within",
          after:
            " a question. For example, the model sometimes gets it right and sometimes gets it wrong.",
        },
      ],
      reason: [
        {
          before: "The group provides the ",
          emphasis: "baseline",
          after: ", so there’s no separate critic to train.",
        },
        {
          before: "Even on a hard question, a ",
          emphasis: "partial solution",
          after: " can teach the model if it outscores the other attempts.",
        },
      ],
    },
  ],
  [
    "dr-grpo",
    {
      summaryEmphasis: "long mistakes",
      useWhen: [
        {
          before: "",
          emphasis: "Wrong answers keep getting longer",
          after: " while accuracy stalls.",
        },
        {
          before: "Your reward scale is meaningful, and you want ",
          emphasis: "a near tie to count less",
          after: " than a clear win.",
        },
      ],
      reason: [
        {
          before: "For the same reward gap, an 800-token mistake gets the ",
          emphasis: "same per-token weight",
          after: " as an 80-token mistake.",
        },
        {
          before:
            "It also drops GRPO’s scaling by the group’s reward standard deviation, so ",
          emphasis: "small reward gaps stay small",
          after: ".",
        },
      ],
    },
  ],
  [
    "dapo",
    {
      summaryEmphasis: "mixed outcomes",
      useWhen: [
        {
          before: "Too many questions produce ",
          emphasis: "all correct or all wrong answers",
          after: ".",
        },
        {
          before: "The model keeps ",
          emphasis: "trying the same approach",
          after: " and rarely explores alternatives.",
        },
      ],
      reason: [
        {
          before: "",
          emphasis: "Skipping tied groups",
          after: " keeps each comparison informative.",
        },
        {
          before: "A ",
          emphasis: "higher clipping limit",
          after: " lets useful rare tokens gain more probability.",
        },
      ],
    },
  ],
  [
    "cispo",
    {
      summaryEmphasis: "keep contributing",
      useWhen: [
        {
          before: "You ",
          emphasis: "reuse the same answers",
          after: " across training updates.",
        },
        {
          before:
            "A token like “wait” helped the model catch a mistake, but its probability ",
          emphasis: "jumped enough to trigger clipping",
          after: ".",
        },
      ],
      reason: [
        {
          before: "The token ",
          emphasis: "still gets credit",
          after: " in an above-average answer.",
        },
        {
          before: "Its ",
          emphasis: "weight is capped",
          after: ", so a big probability jump gives it only a limited boost.",
        },
      ],
    },
  ],
  [
    "gspo",
    {
      summaryEmphasis: "whole answer",
      useWhen: [
        {
          before: "You reuse answers, and a few ",
          emphasis: "token probabilities swing sharply",
          after: " between updates.",
        },
        {
          before:
            "You train a mixture-of-experts model where the same token can be ",
          emphasis: "routed to different experts",
          after: ".",
        },
      ],
      reason: [
        {
          before: "If one word becomes twice as likely, ",
          emphasis: "the answer can still teach",
          after: " the model.",
        },
        {
          before:
            "If a good answer is already much more likely across many steps, ",
          emphasis: "clipping limits the extra push",
          after: ".",
        },
      ],
    },
  ],
  [
    "rloo",
    {
      summaryEmphasis: "average of the other answers",
      useWhen: [
        {
          before: "You can sample ",
          emphasis: "at least two answers per question",
          after: ".",
        },
        {
          before: "Your rewards measure degrees of quality, and ",
          emphasis: "bigger gaps should count more",
          after: ".",
        },
      ],
      reason: [
        {
          before: "Better answers get reinforced. ",
          emphasis: "Weaker ones teach the model",
          after: " what to do less often.",
        },
        {
          before: "",
          emphasis: "Learning from both answers",
          after: " can be as useful as training on the best of four.",
        },
      ],
    },
  ],
  [
    "vapo",
    {
      summaryEmphasis: "uses a critic",
      useWhen: [
        {
          before: "Some problems take ",
          emphasis: "three steps, others thirty",
          after: ".",
        },
        {
          before: "You can check the final answer but have ",
          emphasis: "no scores for the steps",
          after: " along the way.",
        },
      ],
      reason: [
        {
          before: "Feedback ",
          emphasis: "reaches further back",
          after: " in long answers, so early moves can still get credit.",
        },
        {
          before: "Rare correct solutions get ",
          emphasis: "extra training weight",
          after: ", making them easier to repeat.",
        },
      ],
    },
  ],
  [
    "gkd",
    {
      summaryEmphasis: "student writes its own answer",
      useWhen: [
        {
          before: "The student follows worked examples but ",
          emphasis: "goes off track",
          after: " when answering on its own.",
        },
        {
          before: "The teacher can give ",
          emphasis: "next-token probabilities",
          after: " along the student’s answer.",
        },
      ],
      reason: [
        {
          before: "After a wrong turn, the student can still learn ",
          emphasis: "what to try next",
          after: ".",
        },
        {
          before: "",
          emphasis: "Several good continuations",
          after:
            " can get credit, giving the student room to use its own wording.",
        },
      ],
    },
  ],
  [
    "minillm",
    {
      summaryEmphasis: "reverse KL",
      useWhen: [
        {
          before: "A small student struggles to imitate ",
          emphasis: "the full range",
          after: " of a larger teacher’s answers.",
        },
        {
          before: "It ",
          emphasis: "confidently repeats answers",
          after: " the teacher would rarely give.",
        },
      ],
      reason: [
        {
          before: "The student trains on its own answers, so ",
          emphasis: "recurring mistakes get more attention",
          after: ".",
        },
        {
          before: "It can focus on ",
          emphasis: "a few good responses",
          after: " when several are valid.",
        },
      ],
    },
  ],
  [
    "sdft",
    {
      summaryEmphasis: "sees a worked example",
      useWhen: [
        {
          before: "The model does noticeably better when you ",
          emphasis: "show it a demonstration",
          after: ".",
        },
        {
          before: "You want to teach a new skill while ",
          emphasis: "preserving earlier ones",
          after: ".",
        },
      ],
      reason: [
        {
          before: "The teacher can guide the next step even when ",
          emphasis: "the student takes a different route",
          after: ".",
        },
        {
          before: "The student practices ",
          emphasis: "with the question alone",
          after: ", just as it will be used.",
        },
      ],
    },
  ],
]);

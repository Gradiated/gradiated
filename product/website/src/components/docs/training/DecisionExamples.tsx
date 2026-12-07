import { Bug, FileText, Mail } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactElement } from "react";

/* Illustrative answers, not a real run. The state is sketched, not written,
   so the eye goes to the question and its answer. */
type Example = {
  icon: LucideIcon;
  lines: number[];
  question: string;
  options: string[];
} & (
  | { kind: "choice"; answer: string; probabilities: number[] }
  | { kind: "noul"; answer: number }
  | { kind: "score"; answer: number }
);

const EXAMPLES: Example[] = [
  {
    icon: Bug,
    lines: [55, 90, 75, 40],
    question: "Who should answer this?",
    options: ["Engineering", "Support", "Sales"],
    kind: "choice",
    answer: "Engineering",
    probabilities: [0.82, 0.15, 0.03],
  },
  {
    icon: Mail,
    lines: [45, 85, 95, 60],
    question: "Is this spam?",
    options: ["Yes", "No"],
    kind: "noul",
    answer: 0.97,
  },
  {
    icon: FileText,
    lines: [65, 90, 80, 70],
    question: "How clear is this bug report?",
    options: ["Confusing", "Okay", "Crystal clear"],
    kind: "score",
    answer: 1.6,
  },
];

const Response = ({ example }: { example: Example }): ReactElement => {
  if (example.kind === "choice") {
    const [top, ...rest] = example.probabilities;
    return (
      <>
        <p className="gr-dx-dex-answer">{example.answer}</p>
        <span className="gr-dx-dex-segments" aria-hidden="true">
          {example.probabilities.map((p, i) => (
            <span
              data-top={i === 0 ? "true" : undefined}
              key={example.options[i]}
              style={{ width: `${p * 100}%` }}
            />
          ))}
        </span>
        <span className="gr-dx-dex-legend">
          <span>{top.toFixed(2)}</span>
          <span>{rest.map((p) => p.toFixed(2)).join(" · ")}</span>
        </span>
      </>
    );
  }

  if (example.kind === "noul") {
    return (
      <>
        <p className="gr-dx-dex-answer">{example.answer.toFixed(2)}</p>
        <span className="gr-dx-dex-track" aria-hidden="true">
          <b style={{ width: `${example.answer * 100}%` }} />
        </span>
        <span className="gr-dx-dex-legend">
          <span>No</span>
          <span>Yes</span>
        </span>
      </>
    );
  }

  const max = example.options.length - 1;
  return (
    <>
      <p className="gr-dx-dex-answer">{example.answer.toFixed(1)}</p>
      <span className="gr-dx-dex-track" aria-hidden="true">
        <i style={{ left: `${(example.answer / max) * 100}%` }} />
      </span>
      <span className="gr-dx-dex-legend">
        {example.options.map((option) => (
          <span key={option}>{option}</span>
        ))}
      </span>
    </>
  );
};

const DecisionExamples = (): ReactElement => (
  <figure className="gr-dx-dex">
    <div aria-hidden="true" className="gr-dx-dex-row gr-dx-dex-head">
      <span>State</span>
      <span>Question</span>
      <span>Answer</span>
    </div>
    {EXAMPLES.map((example) => {
      const Icon = example.icon;
      return (
        <div className="gr-dx-dex-row" key={example.question}>
          <span aria-hidden="true" className="gr-dx-dex-doc">
            <Icon size={11} strokeWidth={2} />
            {example.lines.map((width, i) => (
              <span key={i} style={{ width: `${width}%` }} />
            ))}
          </span>
          <div>
            <p className="gr-dx-dex-question">{example.question}</p>
            <p className="gr-dx-dex-options">{example.options.join(" · ")}</p>
          </div>
          <div>
            <Response example={example} />
          </div>
        </div>
      );
    })}
  </figure>
);

export default DecisionExamples;

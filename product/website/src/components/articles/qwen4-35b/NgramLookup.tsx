import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import "./ngram-lookup.css";

// "Deck the halls with boughs of holly." split with Qwen 4's tokenizer:
// "boughs" and "holly" are several tokens each. The figure steps through the
// first four tokens only. At the start of the text the missing earlier tokens
// are filler, so those n-grams are shown as empty. For each token the model
// looks up the bigram and trigram ending at it (config ngram_size 3).
const TOKENS = [
  "Deck",
  "the",
  "halls",
  "with",
  "b",
  "ough",
  "s",
  "of",
  "h",
  "olly",
  ".",
];
const STEPS = [0, 1, 2, 3];
const STEP_MS = 2200;

const phrase = (at: number, n: number): string =>
  at - n + 1 < 0
    ? "\u2014"
    : TOKENS.slice(at - n + 1, at + 1)
        .join(" ")
        .replace(" .", ".");

export const NgramLookup = (): ReactElement => {
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const at = STEPS[step];

  useEffect(() => {
    if (
      paused ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return undefined;
    }
    const timer = window.setInterval(
      () => setStep((current) => (current + 1) % STEPS.length),
      STEP_MS,
    );
    return () => window.clearInterval(timer);
  }, [paused]);

  return (
    <figure
      className="ng"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="ng-sentence">
        {TOKENS.map((token, index) => {
          const focus = STEPS.indexOf(index);
          const inGram = index <= at && index > at - 3;

          return (
            <button
              className={`ng-token${index === at ? " ng-token--now" : ""}${inGram && index !== at ? " ng-token--gram" : ""}${index > at ? " ng-token--later" : ""}`}
              disabled={focus < 0}
              key={index}
              onClick={() => focus >= 0 && setStep(focus)}
              type="button"
            >
              {token}
            </button>
          );
        })}
      </div>

      <div aria-live="polite" className="ng-lookups">
        {[2, 3].map((n) => (
          <div className="ng-lookup" key={n}>
            <span className="ng-kind">{n === 2 ? "Bigram" : "Trigram"}</span>
            <span className="ng-phrase">{phrase(at, n)}</span>
          </div>
        ))}
      </div>
    </figure>
  );
};

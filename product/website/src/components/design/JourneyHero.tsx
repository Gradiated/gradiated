import type { ReactElement, ReactNode } from "react";
import { ReadingHead } from "./Reading";
import type { ReadingHeadProps } from "./Reading";

/* A journey's opening, laid out like any article's: the poster beside the
   title and its details, then a rule before the journey's own flow. */
export const JourneyHero = ({
  art,
  illustration,
  illustrationLabel,
  intro,
  ...head
}: ReadingHeadProps & {
  art?: string;
  /* A live cover plays on hover or keyboard focus, so it takes focus and
     says what it shows. */
  illustration?: ReactNode;
  illustrationLabel?: string;
  intro?: ReactNode;
}): ReactElement => (
  <div className="gr-journey-hero">
    <div className="gr-read-grid">
      <aside className="gr-read-side">
        {art ? (
          <span
            aria-hidden
            className="gr-read-cover"
            style={{ backgroundImage: `url(${art})` }}
          />
        ) : (
          <span
            aria-label={illustrationLabel}
            className="gr-read-cover"
            data-grain-trigger=""
            role="img"
            tabIndex={0}
          >
            {illustration}
          </span>
        )}
      </aside>
      <div className="gr-read-body">
        <ReadingHead {...head} />
        {intro ? <div className="gr-journey-intro">{intro}</div> : null}
      </div>
    </div>
    <hr className="gr-journey-rule" />
  </div>
);

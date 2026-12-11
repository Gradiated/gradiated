import type { ReactElement, ReactNode } from "react";
import { ReadingHead } from "./Reading";
import type { ReadingHeadProps } from "./Reading";

/* A journey's opening, laid out like any article's: the poster beside the
   title and its details, then a rule before the journey's own flow. */
export const JourneyHero = ({
  art,
  illustration,
  illustrationLabel,
  illustrationToggles,
  intro,
  ...head
}: ReadingHeadProps & {
  art?: string;
  /* A live cover plays on hover or keyboard focus, so it takes focus and
     says what it shows. */
  illustration?: ReactNode;
  illustrationLabel?: string;
  /* A cover the reader presses to change, rather than hovers. */
  illustrationToggles?: boolean;
  intro?: ReactNode;
}): ReactElement => (
  // The title block comes first so keyboard focus meets the byline before
  // the (focusable) cover; on desktop the grid places each column.
  <div className="gr-journey-hero">
    <div className="gr-read-grid">
      <div className="gr-read-body">
        <ReadingHead {...head} />
        {intro ? <div className="gr-journey-intro">{intro}</div> : null}
      </div>
      <aside className="gr-read-side">
        {art ? (
          <span
            aria-hidden
            className="gr-read-cover"
            style={{ backgroundImage: `url(${art})` }}
          />
        ) : !illustrationLabel ? (
          // Without a label it cannot say what it shows, so it stays out of
          // the focus order like a poster.
          <span aria-hidden className="gr-read-cover">
            {illustration}
          </span>
        ) : illustrationToggles ? (
          <button
            aria-label={illustrationLabel}
            aria-pressed={false}
            className="gr-read-cover"
            data-grain-trigger=""
            type="button"
          >
            {illustration}
          </button>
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
    </div>
    <hr className="gr-journey-rule" />
  </div>
);

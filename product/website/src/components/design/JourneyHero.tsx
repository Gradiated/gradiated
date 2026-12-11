import type { ReactElement, ReactNode } from "react";
import { ReadingHead } from "./Reading";
import type { ReadingHeadProps } from "./Reading";

/* A journey's opening, laid out like any article's: the poster beside the
   title and its details, then a rule before the journey's own flow. */
export const JourneyHero = ({
  art,
  illustration,
  intro,
  ...head
}: ReadingHeadProps & {
  art?: string;
  illustration?: ReactNode;
  intro?: ReactNode;
}): ReactElement => (
  <div className="gr-journey-hero">
    <div className="gr-read-grid">
      <aside className="gr-read-side">
        <span
          aria-hidden
          className="gr-read-cover"
          style={art ? { backgroundImage: `url(${art})` } : undefined}
        >
          {art ? null : illustration}
        </span>
      </aside>
      <div className="gr-read-body">
        <ReadingHead {...head} />
        {intro}
      </div>
    </div>
    <hr className="gr-journey-rule" />
  </div>
);

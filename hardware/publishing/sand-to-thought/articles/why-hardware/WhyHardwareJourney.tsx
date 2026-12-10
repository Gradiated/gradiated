import { useRef } from "react";
import { SandRiverArtwork } from "../../../../../product/website/src/components/sand-library/SandRiverArtwork";
import { SectionFab } from "../../../../../product/website/src/components/design";
import { useRailDocNav } from "../../../../../product/website/src/components/design/RailShell";
import { displayDate } from "../../../../../product/website/src/library-stories";
import { ArticleOpening } from "../../shared/ArticleOpening";
import { OpeningStage, openingFrames } from "./OpeningStage";
import script from "./script.md?cited-article";
import "./why-hardware.css";

const [workingNotes] = script.scenes.filter(({ key }) => key === "working-notes");
const opening = script.scenes.filter(({ key }) => Object.hasOwn(openingFrames, key));
const remaining = script.scenes.filter(
  ({ key }) => key !== "working-notes" && !Object.hasOwn(openingFrames, key),
);

const contents = script.scenes.flatMap(({ key, html }) => {
  const heading = html.match(/<h2[^>]*>(.*?)<\/h2>/s);

  return heading
    ? [{ href: `#${key}`, label: heading[1].replace(/<[^>]+>/g, "") }]
    : [];
});

const navigation = {
  title: "Sand to Thought",
  groups: [{ items: contents }],
  backHref: "/library/sand-to-thought/",
};

export const WhyHardwareJourney = ({
  author,
  publishedAt,
}: {
  author?: string;
  publishedAt: string;
}) => {
  const journey = useRef<HTMLDivElement>(null);
  useRailDocNav(navigation);

  return (
    <main className="why-hardware">
      <article className="why-hardware-article">
        <SectionFab label="Article contents">
          {contents.map(({ href, label }) => (
            <a className="gr-fab-link" href={href} key={href}>
              {label}
            </a>
          ))}
        </SectionFab>
        <button
          className="why-hardware-cover"
          type="button"
          aria-label="Reveal the river in the sand"
          aria-pressed={false}
        >
          <SandRiverArtwork />
        </button>
        <header className="why-hardware-introduction">
          <ArticleOpening html={script.introduction} />
          <p className="why-hardware-byline">
            {author && `${author} · `}
            <time dateTime={publishedAt}>{displayDate(publishedAt)}</time>
          </p>
        </header>
        <div className="why-hardware-journey" ref={journey}>
          <OpeningStage journey={journey} />
          <div className="why-hardware-body">
            {opening.map(({ key, html }) => (
              <section
                className="gr-prose"
                dangerouslySetInnerHTML={{ __html: html }}
                data-opening-scene
                id={key}
                key={key}
              />
            ))}
          </div>
        </div>
        <div className="why-hardware-end">
          {remaining.map(({ key, html }) => (
            <section
              className="gr-prose"
              dangerouslySetInnerHTML={{ __html: html }}
              id={key}
              key={key}
            />
          ))}
          <div
            className="gr-prose"
            dangerouslySetInnerHTML={{ __html: script.bibliography }}
          />
          {workingNotes && (
            <section
              className="gr-prose why-hardware-notes"
              dangerouslySetInnerHTML={{ __html: workingNotes.html }}
              id={workingNotes.key}
            />
          )}
        </div>
      </article>
    </main>
  );
};

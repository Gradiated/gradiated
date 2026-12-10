import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { articles } from "../articles";
import {
  Band,
  Footer,
  GridIcon,
  ListIcon,
  Module,
  Nav,
  Reveal,
  StoryList,
  StoryRow,
  Substrate,
} from "../components/design";
import type { Story, StoryArt } from "../components/design";
import { SandCircuitArtwork } from "../components/design/SandCircuitArtwork";
import { ChipLayersArtwork } from "../components/sand-library/ChipLayersArtwork";
import { SandRiverArtwork } from "../components/sand-library/SandRiverArtwork";
import { displayDate, libraryStories } from "../library-stories";
import "../styles/index.css";
import "../components/sand-library/sand-library.css";

const SAND_OVERVIEW_PATH =
  "/library/sand-to-thought/how-to-get-an-answer-out-of-sand/";
const FPGA_PATH = "/library/sand-to-thought/fpga/";
const WHY_HARDWARE_PATH = "/library/sand-to-thought/why-hardware/";

/* Journeys with a poster show it; the rest keep their live illustration. */
const JOURNEY_ART: Record<string, StoryArt> = {
  "/library/sand-to-thought/fabricating-a-transistor/": {
    tall: "/brand/library/print-transistor.webp",
  },
};

const JourneyIllustration = ({ path }: { path: string }): ReactElement => {
  if (path === SAND_OVERVIEW_PATH) return <SandCircuitArtwork />;
  if (path === WHY_HARDWARE_PATH) return <SandRiverArtwork />;

  return <ChipLayersArtwork variant={path === FPGA_PATH ? "fpga" : "chip"} />;
};

const journeys: Array<Story & { publishedAt: string }> = articles
  .filter((article) => article.collection === "sand-to-thought")
  .map((article) => ({
    art: JOURNEY_ART[article.path],
    date: displayDate(article.publishedAt),
    dateTime: article.status === "draft" ? undefined : article.publishedAt,
    href: article.path,
    illustration: JOURNEY_ART[article.path] ? undefined : (
      <JourneyIllustration path={article.path} />
    ),
    kind: "note",
    lede: article.description,
    readingMinutes:
      article.path === WHY_HARDWARE_PATH ? 4 : article.readingMinutes,
    publishedAt: article.publishedAt,
    title: article.title,
  }));

const publishedAtByPath = new Map(
  articles.map((article) => [article.path, article.publishedAt]),
);

export const LibraryPage = (): ReactElement => {
  const [view, setView] = useState<"grid" | "list">("grid");
  const shown = useMemo(
    () =>
      [
        ...libraryStories
          .filter((story) => story.kind === "note")
          .map((story) => ({
            ...story,
            publishedAt: publishedAtByPath.get(story.href) ?? "",
          })),
        ...journeys,
      ].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    [],
  );

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <header className="gr-masthead">
            <div className="gr-masthead-line">
              <div>
                <Reveal as="h1" by="word" className="gr-masthead-title">
                  Library
                </Reveal>
              </div>

              <div className="gr-library-controls">
                <button
                  aria-label={
                    view === "grid" ? "Show as a list" : "Show as a grid"
                  }
                  className="gr-library-view"
                  onClick={() => setView(view === "grid" ? "list" : "grid")}
                  type="button"
                >
                  {view === "grid" ? <ListIcon /> : <GridIcon />}
                </button>
              </div>
            </div>
          </header>

          {view === "list" ? (
            <StoryList stories={shown} />
          ) : (
            <div className="gr-library-grid">
              <StoryRow
                columns="repeat(3, var(--card-narrow))"
                stories={shown}
                uniform
              />
            </div>
          )}
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};

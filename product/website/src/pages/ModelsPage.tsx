import { useState } from "react";
import type { ReactElement } from "react";
import {
  Arrow,
  Band,
  Footer,
  GridIcon,
  ListIcon,
  ModelArt,
  Module,
  Nav,
  Reveal,
  StoryList,
  StoryRow,
  Substrate,
} from "../components/design";
import type { Story } from "../components/design";
import { models } from "../models";
import "../styles/index.css";

/**
 * The model listing: /models/.
 *
 * Laid out as the Library is, with the Library's own pieces: the masthead
 * with its grid/list toggle, the same cards and the same list rows. Each
 * model's live gradient stands in for a poster, its one-liner is the
 * standfirst, and its maker sits where a piece's date would.
 */

const stories: Story[] = models.map((model) => ({
  date: [model.maker, ...(model.variants ?? []).map((v) => `+ ${v.label}`)]
    .filter(Boolean)
    .join(" · "),
  href: `/models/${model.slug}/`,
  illustration: (
    <ModelArt
      gradiated={model.gradiated}
      icon={model.icon}
      name={model.name}
      slug={model.slug}
    />
  ),
  kind: "note",
  lede: model.oneLiner,
  title: model.name,
}));

export const ModelsPage = (): ReactElement => {
  const [view, setView] = useState<"grid" | "list">("grid");

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <header className="gr-masthead">
            <div className="gr-masthead-line">
              <div>
                <Reveal as="h1" by="word" className="gr-masthead-title">
                  Models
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
            <StoryList stories={stories} />
          ) : (
            <div className="gr-library-grid">
              <StoryRow
                columns="repeat(3, var(--card-narrow))"
                stories={stories}
                uniform
              />
            </div>
          )}

          <p className="gr-models-request">
            <span className="gr-muted">Don&apos;t see a model you want?</span>{" "}
            <a
              className="gr-link"
              href="mailto:hello@gradiated.com?subject=Model%20request"
            >
              Raise a model request
              <Arrow />
            </a>
          </p>
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};

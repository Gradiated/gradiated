import { useState } from "react";
import type { ReactElement } from "react";
import {
  Arrow,
  Band,
  Footer,
  GridIcon,
  ListIcon,
  ModelThumb,
  Module,
  Nav,
  Reveal,
  StoryList,
  Substrate,
} from "../components/design";
import type { Story } from "../components/design";
import { models } from "../models";
import "../styles/index.css";

const stories: Story[] = models.map((model) => ({
  date: [model.maker, ...(model.variants ?? []).map((v) => `+ ${v.label}`)]
    .filter(Boolean)
    .join(" · "),
  href: `/models/${model.slug}/`,
  thumb: (
    <ModelThumb
      color={model.menuColor}
      gradiated={model.gradiated}
      icon={model.icon}
      name={model.name}
      thumbnail={model.thumbnail}
    />
  ),
  kind: "note",
  lede: model.oneLiner,
  title: model.name,
}));

export const ModelsPage = (): ReactElement => {
  const [view, setView] = useState<"grid" | "list">("list");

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
            <div className="gr-papers-grid gr-models-grid">
              {stories.map((story) => (
                <article className="gr-papers-card" key={story.href}>
                  <span className="gr-models-grid-thumb">{story.thumb}</span>
                  <a
                    className="gr-papers-card-title gr-papers-stretched-link"
                    href={story.href}
                  >
                    {story.title}
                  </a>
                  <span className="gr-papers-card-meta">{story.date}</span>
                  <p className="gr-papers-oneliner">{story.lede}</p>
                </article>
              ))}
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

import type { ReactElement } from "react";
import {
  Arrow,
  Band,
  Footer,
  ModelThumb,
  Module,
  Nav,
  Reveal,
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

export const ModelsPage = (): ReactElement => (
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
          </div>
        </header>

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

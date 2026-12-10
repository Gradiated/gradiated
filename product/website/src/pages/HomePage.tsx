import { Link } from "react-router-dom";
import type { ReactElement } from "react";
import {
  Arrow,
  Band,
  Footer,
  Module,
  Nav,
  PixelIcon,
  StoryRow,
  Substrate,
} from "../components/design";
import { libraryStories } from "../library-stories";
import { GRAD_REPO_URL, POST_TRAINING_LOGIN_URL } from "../urls";
import { ChipRunner } from "./ChipRunner";
import { HeroCollage } from "./HeroCollage";
import { ModelRoadmap } from "./ModelRoadmap";
import { SpecializedModels } from "./SpecializedModels";
import "../styles/index.css";
import "./home-lab.css";

export const HomePage = (): ReactElement => (
  <Substrate>
    <Nav />

    <Band>
      <Module bleed className="gr-module--fold" index={0}>
        <div className="gr-lab-stage">
          <HeroCollage />
          <div className="gr-lab-hero">
            <a
              className="gr-lab-announce"
              href={GRAD_REPO_URL}
              rel="noreferrer"
              target="_blank"
            >
              <img
                alt=""
                decoding="async"
                height={24}
                src="/brand/home/icon-sdk.webp"
                width={24}
              />
              Preview GRAD
              <Arrow />
            </a>
            <h1 className="gr-display gr-home-title">
              Turn production traces into small models that do one job well
            </h1>
            <p className="gr-lab-lede">
              We believe in an open source, distributed future for AI models,
              where developers control what they build and where it runs. We got
              tired of one API deciding what our products cost and how they
              behave. So we train models for everyday software work and release
              the weights so you can run them yourself.
            </p>
            <div className="gr-home-actions">
              <a
                className="gr-button gr-button--main"
                href={POST_TRAINING_LOGIN_URL}
              >
                Start Research <Arrow />
              </a>
              <Link
                className="gr-button gr-button--secondary"
                to="/docs/training/"
              >
                View Docs <Arrow />
              </Link>
            </div>
          </div>
        </div>
      </Module>
    </Band>

    <Band>
      <Module index={1}>
        <SpecializedModels />
      </Module>
    </Band>

    <ModelRoadmap />

    <Band>
      <Module index={2}>
        <div className="gr-news-head">
          <h2 className="gr-heading">Latest from the lab</h2>
          <a className="gr-link" href="/library/">
            <PixelIcon name="book-open" />
            Read the Library <Arrow />
          </a>
        </div>
        {/* The Library's own grid, so these cards are the Library's cards. */}
        <div className="gr-news gr-library-grid">
          <StoryRow
            columns="repeat(3, var(--card-narrow))"
            stories={libraryStories.slice(0, 3)}
            uniform
          />
        </div>

        <section className="gr-home-cta" aria-labelledby="lab-training-title">
          <ChipRunner />
          <h2 className="gr-heading gr-home-cta-title" id="lab-training-title">
            Get your own model running
          </h2>
          <p className="gr-body gr-muted gr-lab-cta-copy">
            Our goal is to help our customers build small models that do one
            thing really well. Start research to train your first one with our
            post-training tools.
          </p>
          <div className="gr-home-actions">
            <a
              className="gr-button gr-button--main"
              href={POST_TRAINING_LOGIN_URL}
            >
              Start Research <Arrow />
            </a>
          </div>
        </section>
      </Module>
    </Band>

    <Band>
      <Footer index={3} />
    </Band>
  </Substrate>
);

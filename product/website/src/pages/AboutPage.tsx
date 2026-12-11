import type { ReactElement } from "react";
import {
  Arrow,
  Band,
  CollageHero,
  type CollageLayer,
  Features,
  Footer,
  Module,
  Nav,
  PixelIcon,
  Reveal,
  Substrate,
} from "../components/design";
import { MemberGrid } from "../components/team/MemberCard";
import { team } from "../team";
import "../styles/index.css";

const ASSETS = "/assets/about";

const BOOKING_URL = "https://cal.com/team/gradiated/chat-with-gradiated";

const TITLE = ["From PostHog,", "for Inference"];

const COLLAGE: CollageLayer[] = [
  {
    drift: 0.2,
    file: "hero-poster.webp",
    fill: { by: "width", x: "left", y: "bottom" },
    from: { r: -4, x: -6, y: 12 },
    left: 0,
    top: 1642,
    width: 1115,
  },
  {
    drift: 0.3,
    file: "hero-map.webp",
    fill: { by: "height", x: "right", y: "top" },
    from: { r: 3, x: 4, y: -8 },
    left: 1486,
    top: 0,
    width: 1443,
  },
  {
    drift: 0.12,
    file: "hero-paper.webp",
    fill: { by: "width", x: "left", y: "bottom" },
    from: { r: -2, x: -3, y: 16 },
    left: 0,
    top: 1170,
    width: 2245,
  },
  {
    drift: 0.05,
    file: "hero-photo.webp",
    fill: { by: "height", share: 0.62, x: "right", y: "bottom" },
    from: { r: 1.5, x: 7, y: 2 },
    left: 1178,
    top: 8,
    width: 1750,
  },
];

const PRINCIPLES = [
  {
    body: "Gradiated is a brand owned by PostHog Inc. It carries the same builder-first approach into the infrastructure underneath AI products.",
    icon: <PixelIcon name="buildings" />,
    title: "One company",
  },
  {
    body: "Gradiated exists so one team can concentrate on training, serving, and optimizing open models without diluting that work.",
    icon: <PixelIcon name="crosshair" />,
    title: "A distinct focus",
  },
  {
    body: "Make open models a practical choice for real work: measure what good looks like, train models that beat the frontier at it, and serve them reliably.",
    icon: <PixelIcon name="flag" />,
    title: "A practical goal",
  },
];

export const AboutPage = (): ReactElement => {
  return (
    <Substrate>
      <Nav />

      <Band>
        <CollageHero
          canvas={{ height: 2120, width: 2928 }}
          className="gr-module--about-hero"
          layers={COLLAGE}
          path={ASSETS}
        >
          <h1 className="gr-collage-hero-title">
            {TITLE.map((line, index) => (
              <span className="gr-hero-line" key={line}>
                <Reveal by="word" from={index * 2}>
                  {line}
                </Reveal>
              </span>
            ))}
          </h1>
          <p className="gr-body gr-muted">
            Gradiated began inside PostHog, from a question about what AI
            builders would need next: open models good enough to replace
            frontier models on their own work. PostHog created Gradiated as a
            focused brand for answering that question, from post-training down
            to the systems that serve the models.
          </p>
          <div className="gr-page-hero-actions">
            <a className="gr-button gr-button--main" href={BOOKING_URL}>
              Talk to us
              <Arrow />
            </a>
            <a className="gr-button gr-button--secondary" href="/careers/">
              Join us
              <Arrow />
            </a>
          </div>
        </CollageHero>

        <Module className="gr-module--about-why" index={1}>
          <Features items={PRINCIPLES} />
        </Module>

        <Module className="gr-module--about-team" index={2}>
          <div className="gr-about-team-head">
            <h2 className="gr-section-title">The Team</h2>
            <a className="gr-button gr-button--secondary" href="/team/">
              Meet the team
              <Arrow />
            </a>
          </div>
          <MemberGrid
            className="gr-member-grid--about"
            detail="none"
            members={team}
          />

          <div className="gr-about-silicon">
            <h2 className="gr-section-title">
              Better than frontier.
              <br />
              Owned by you.
            </h2>
            <p className="gr-body gr-muted">
              Most of the work AI does is specific, and on specific work a model
              trained on the job beats a model built for everything. We help
              teams turn their production traces into open models that
              outperform frontier models on their own tasks. Those models run
              faster, cost a fraction as much, and belong to the people who rely
              on them. We think the future is millions of models like this, not
              one.
            </p>
          </div>
        </Module>
      </Band>

      <Band>
        <Footer index={3} />
      </Band>
    </Substrate>
  );
};

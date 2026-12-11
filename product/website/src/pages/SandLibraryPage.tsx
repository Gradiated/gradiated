import type { ReactElement } from "react";
import { articles } from "../articles";
import {
  Arrow,
  Band,
  Footer,
  Module,
  Nav,
  Substrate,
} from "../components/design";
import { SandCircuitArtwork } from "../components/design/SandCircuitArtwork";
import { ChipLayersArtwork } from "../components/sand-library/ChipLayersArtwork";
import { SandRiverArtwork } from "../components/sand-library/SandRiverArtwork";
import "../styles/index.css";
import "../components/sand-library/sand-library.css";

export const SandLibraryPage = (): ReactElement => {
  const overview = articles.find(
    (article) =>
      article.path ===
      "/library/sand-to-thought/how-to-get-an-answer-out-of-sand/",
  );
  const deepDives = articles.filter(
    (article) =>
      article.collection === "sand-to-thought" && article !== overview,
  );

  return (
    <Substrate>
      <Nav />
      <main className="sand-library">
        <Band>
          <Module className="gr-module--top" index={0}>
            <header className="gr-masthead">
              <h1 className="gr-masthead-title">Sand to Thought</h1>
            </header>
            {overview && (
              <article className="sand-library-card sand-library-card--lead">
                <a
                  className="sand-library-link sand-cover"
                  href={overview.path}
                >
                  <div className="sand-library-art sand-library-art--overview">
                    <SandCircuitArtwork />
                  </div>
                  <div className="sand-library-copy">
                    <p className="gr-label">Start here</p>
                    <h2 className="sand-library-title">
                      <span>{overview.title}</span>
                      <Arrow />
                    </h2>
                    <p className="sand-library-description">
                      An illustrated journey from silicon to circuits that
                      calculate and remember.
                    </p>
                  </div>
                </a>
              </article>
            )}
            {deepDives.length > 0 && (
              <section
                className="sand-library-dives"
                aria-labelledby="sand-deep-dives"
              >
                <h2 id="sand-deep-dives" className="gr-label">
                  Deep dives
                </h2>
                <div className="sand-library-grid">
                  {deepDives.map((article) => {
                    const fpga =
                      article.path === "/library/sand-to-thought/fpga/";
                    const fabrication =
                      article.path ===
                      "/library/sand-to-thought/fabricating-a-transistor/";
                    const whyHardware =
                      article.path === "/library/sand-to-thought/why-hardware/";
                    const section = fpga
                      ? "FPGAs"
                      : fabrication
                        ? "Fabrication"
                        : "";
                    const label = [
                      section,
                      article.status === "draft" ? "Draft" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    const description = fabrication
                      ? "Follow a silicon wafer through the machines that build a working NOT gate."
                      : fpga
                        ? "A chip you can reconfigure."
                        : article.description;

                    return (
                      <article className="sand-library-card" key={article.path}>
                        <a className="sand-library-link" href={article.path}>
                          <div className="sand-library-art">
                            {whyHardware ? (
                              <SandRiverArtwork />
                            ) : (
                              <ChipLayersArtwork
                                variant={fpga ? "fpga" : "chip"}
                              />
                            )}
                          </div>
                          <div className="sand-library-copy">
                            {label && <p className="gr-label">{label}</p>}
                            <h3 className="sand-library-title">
                              <span>{article.title}</span>
                              <Arrow />
                            </h3>
                            {description && (
                              <p className="sand-library-description">
                                {description}
                              </p>
                            )}
                          </div>
                        </a>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
          </Module>
        </Band>
      </main>
      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};

import type { ComponentType, ReactElement, ReactNode } from "react";
import {
  Band,
  Footer,
  JourneyHero,
  Module,
  Nav,
  Reading,
  Substrate,
} from "../components/design";
import { authorOf } from "../articles";
import type { Article } from "../articles";
import {
  DocsCodeBlock,
  DocsInlineCode,
} from "../components/docs/DocsCodeBlock";
import {
  JOURNEY_ART,
  JourneyIllustration,
  journeyIllustrationLabel,
  journeyIllustrationToggles,
} from "../components/sand-library/journey-art";
import { displayDate, storyAt } from "../library-stories";
import "../styles/index.css";

const articleContent = import.meta.glob<{
  default: ComponentType<Record<string, unknown>>;
}>("../../content/articles/*.mdx", { eager: true });

export const ArticleReadingPage = ({
  article,
}: {
  article: Article;
}): ReactElement => {
  const Content = articleContent[`../${article.file}`]?.default;
  if (!Content) throw new Error(`Missing article component: ${article.file}`);

  const head = {
    author: article.author,
    authorHref: authorOf(article)?.path,
    authorTitle:
      article.authorTitle ??
      // "Technical Staff – Hardware" is "Technical Staff" in a byline.
      authorOf(article)?.role.split(/\s+[–—-]\s+/)[0],
    byline:
      article.status === "draft" ? undefined : displayDate(article.publishedAt),
    bylineDateTime:
      article.status === "draft" ? undefined : article.publishedAt,
    lede: article.description,
    readingMinutes: article.readingMinutes,
    title: article.title,
  };

  if (article.layout === "journey") {
    return (
      <Substrate>
        <Nav />
        <Content
          article={article}
          hero={(intro?: ReactNode) => (
            <JourneyHero
              {...head}
              // A journey's byline may use a shorter name than the profile.
              author={article.authorDisplayName ?? article.author}
              art={JOURNEY_ART[article.path]?.tall}
              illustration={<JourneyIllustration path={article.path} />}
              illustrationLabel={journeyIllustrationLabel(article.path)}
              illustrationToggles={journeyIllustrationToggles(article.path)}
              intro={intro}
            />
          )}
        />
        <Band>
          <Footer index={1} />
        </Band>
      </Substrate>
    );
  }

  return (
    <Substrate>
      <Nav />
      <Band>
        <Module className="gr-module--top" index={0}>
          <Reading
            {...head}
            art={storyAt(article.path)?.art?.tall}
            cover={storyAt(article.path)?.cover}
            id={article.path.split("/").filter(Boolean).pop()}
            links={article.links}
            note={article.note}
            tags={[article.category === "hardware" ? "Hardware" : "Notes"]}
          >
            <Content
              components={{ code: DocsInlineCode, pre: DocsCodeBlock }}
            />
          </Reading>
        </Module>
      </Band>
      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};

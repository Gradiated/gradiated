import sand from "../content/articles/sand/script.md?sand-article";
import fabrication from "../content/articles/fabricating-a-transistor/script.md?fabrication-article";
import fpga from "../../../hardware/publishing/sand-to-thought/articles/fpga/script.md?cited-article";
import whyHardware from "../../../hardware/publishing/sand-to-thought/articles/why-hardware/script.md?cited-article";
import { buildArticleRegistry } from "./article-metadata";
import { team } from "./team";

const journeyProse = (article: typeof fabrication): string =>
  [article.introduction, ...article.scenes.map((scene) => scene.html)].join(
    " ",
  );

export const articles = buildArticleRegistry(
  import.meta.glob<string>("../content/articles/*.mdx", {
    eager: true,
    query: "?raw",
    import: "default",
  }),
  import.meta.env.DEV || import.meta.env.PREVIEW,
  {
    "/library/sand-to-thought/how-to-get-an-answer-out-of-sand/": sand,
    "/library/sand-to-thought/fabricating-a-transistor/":
      journeyProse(fabrication),
    "/library/sand-to-thought/fpga/": journeyProse(fpga),
    "/library/sand-to-thought/why-hardware/": journeyProse(whyHardware),
  },
);
export type Article = (typeof articles)[number];

// The author's profile lists the piece, so an author must be on the team.
const unknown = articles.filter(
  (article) => !team.some((member) => member.name === article.author),
);
if (unknown.length > 0) {
  throw new Error(
    `Library pieces need an \`author\` named exactly as in content/team/: ${unknown
      .map((article) => `${article.path} ("${article.author}")`)
      .join(", ")}.`,
  );
}

export const authorOf = (article: Article) =>
  team.find((member) => member.name === article.author);

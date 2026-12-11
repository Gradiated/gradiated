const { existsSync, readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { readReferences, referenceFileFor } = require("./article-citations.cjs");
const { renderPost } = require("./sand-renderer.cjs");

const entities = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

/* Loads a Sand to Thought script (`script.md?sand-article`) as its rendered
   page and its contents. `complete` serves every scene, past the
   publication's cut-off, as development and previews do. Shared by the site
   and its tests. */
const sandArticlePlugin = ({ complete }) => ({
  name: "sand-article",
  enforce: "pre",
  load(id) {
    if (!id.endsWith(".md?sand-article")) return;

    const file = id.slice(0, -"?sand-article".length);
    const manifest = join(dirname(file), "scenes.json");
    const publicationFile = join(dirname(file), "publication.json");
    this.addWatchFile(file);
    this.addWatchFile(manifest);
    this.addWatchFile(publicationFile);
    const references = referenceFileFor(file);
    if (existsSync(references)) this.addWatchFile(references);

    const source = readFileSync(file, "utf8");
    const scenes = JSON.parse(readFileSync(manifest, "utf8"));
    const template = "<!--{{TITLE}}-->{{ARTICLE}}";
    const sources = readReferences(file);
    // Every scene renders first, published or not, so an error anywhere in
    // the script fails the build; a published build then keeps its excerpt.
    const everything = renderPost(source, template, scenes, undefined, sources);
    const html = complete
      ? everything
      : renderPost(
          source,
          template,
          scenes,
          JSON.parse(readFileSync(publicationFile, "utf8")),
          sources,
        );
    const contents = Array.from(
      html.matchAll(/<section[^>]* id="([^"]+)">\s*<h2>([\s\S]*?)<\/h2>/g),
      ([, id, heading]) => ({
        id,
        label: heading
          .replace(/<[^>]*>/g, "")
          .replace(/&(amp|lt|gt|quot|#39);/g, (entity) => entities[entity]),
      }),
    );

    return `export const contents = ${JSON.stringify(contents)}; export default ${JSON.stringify(html)};`;
  },
});

module.exports = { sandArticlePlugin };

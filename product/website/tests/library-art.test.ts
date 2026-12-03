import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildArticleRegistry } from "../src/article-metadata";
import { FEATURED_WRITING, NOTE_ART } from "../src/library-art";

/* The flyout's picks are written out by hand so the nav need not load the
   article registry. These keep that copy honest against the files. */

const articleDir = join(import.meta.dirname, "..", "content", "articles");
const articles = buildArticleRegistry(
  Object.fromEntries(
    readdirSync(articleDir)
      .filter((file) => file.endsWith(".mdx"))
      .map((file) => [file, readFileSync(join(articleDir, file), "utf8")]),
  ),
  false,
);

it("features published Library pieces under their own titles", () => {
  for (const pick of FEATURED_WRITING) {
    const article = articles.find((entry) => entry.path === pick.href);
    expect(article, pick.href).toBeDefined();
    expect(article?.collection).toBe("library");
    expect(pick.title).toBe(article?.title);
    expect(pick.blurb).toBe(article?.description);
  }
});

it("features only pieces with real artwork", () => {
  for (const pick of FEATURED_WRITING) {
    expect(NOTE_ART[pick.href]?.tall, pick.href).toBeTruthy();
  }
});

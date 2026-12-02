import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import mdx from "@mdx-js/rollup";
import { defineConfig, loadEnv, searchForWorkspaceRoot } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import { all } from "lowlight";
import { remarkSafeMath } from "./src/lib/remark-safe-math.js";
import { POST as suggestModelName } from "./api/model-name-suggestions.js";
import { parseArticleMetadata } from "./src/article-metadata.js";

const require = createRequire(import.meta.url);
const {
  readReferences,
  referenceFileFor,
  articleCitationsPlugin,
  remarkArticleCitations,
} = require("./scripts/article-citations.cjs") as {
  readReferences(path: string): Record<string, unknown>;
  referenceFileFor(path: string): string;
  articleCitationsPlugin(): Plugin;
  remarkArticleCitations: () => (
    tree: unknown,
    file: { path?: string },
  ) => void;
};
const { rehypeArticleExternalLinks } =
  require("./scripts/article-links.cjs") as {
    rehypeArticleExternalLinks: () => (
      tree: unknown,
      file: { path?: string },
    ) => void;
  };
const { remarkDocsModels } = require("./scripts/docs-models.cjs") as {
  remarkDocsModels: () => (tree: unknown) => void;
};
const { rehypeDocsCodeMeta } = require("./scripts/docs-code-meta.cjs") as {
  rehypeDocsCodeMeta: () => (tree: unknown) => void;
};
const { renderPost } = require("./scripts/sand-renderer.cjs") as {
  renderPost(
    source: string,
    template: string,
    scenes: string[],
    publication: { publishedThrough: string; footer: string } | undefined,
    sources: Record<string, unknown>,
  ): string;
};

const mdxPlugin = mdx({
  remarkPlugins: [
    remarkFrontmatter,
    remarkGfm,
    remarkSafeMath,
    remarkDocsModels,
    remarkArticleCitations,
  ],
  rehypePlugins: [
    [rehypeKatex, { strict: "ignore" }],
    [rehypeHighlight, { detect: false, languages: all }],
    rehypeDocsCodeMeta,
    rehypeArticleExternalLinks,
  ],
});

const modelNameSuggestions: Plugin = {
  name: "model-name-suggestions",
  apply: "serve",
  configureServer(server) {
    // Vercel provides these in deployments; locally they come from .env.local.
    const local = loadEnv(server.config.mode, process.cwd(), [
      "MODEL_NAME_",
      "KV_",
      "UPSTASH_",
    ]);
    for (const [key, value] of Object.entries(local))
      process.env[key] ??= value;
    server.middlewares.use(
      "/api/model-name-suggestions",
      async (request, response) => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(request.headers)) {
          if (value !== undefined)
            headers.set(key, Array.isArray(value) ? value.join(", ") : value);
        }

        const init = {
          method: request.method,
          headers,
          body:
            request.method === "POST"
              ? (Readable.toWeb(request) as ReadableStream<Uint8Array>)
              : undefined,
          duplex: "half",
        };
        try {
          const result = await suggestModelName(
            new Request(
              `http://${request.headers.host}/api/model-name-suggestions`,
              init,
            ),
          );
          response.writeHead(result.status, Object.fromEntries(result.headers));
          response.end(await result.text());
        } catch {
          response.writeHead(500);
          response.end();
        }
      },
    );
  },
};

/* Job postings come only from Ashby, synced into src/ashby-jobs.generated.ts.
   `pnpm build` syncs before building; the dev server does it on start, so a
   fresh checkout's careers page is not empty. Offline, or after 10 seconds, it
   carries on with the generated file as it is. */
const syncAshbyJobs: Plugin = {
  name: "sync-ashby-jobs",
  apply: "serve",
  buildStart() {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./scripts/sync-ashby-jobs.ts", import.meta.url))],
      {
        env: { ...process.env, ASHBY_SYNC_OPTIONAL: "1" },
        stdio: "inherit",
        // A stalled connection to Ashby must not hold up the dev server.
        timeout: 10_000,
      },
    );
    if (result.error) {
      console.warn(
        `Ashby job sync did not finish (${result.error.message}); starting with src/ashby-jobs.generated.ts as it is.`,
      );
    }
  },
};

/* A profile's city is turned into map coordinates once and kept in
   src/team-places.generated.json. The dev server looks up any new city on
   start; offline, that person is simply left off the map. */
const syncTeamPlaces: Plugin = {
  name: "sync-team-places",
  apply: "serve",
  buildStart() {
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("./scripts/sync-team-places.ts", import.meta.url),
        ),
      ],
      {
        env: { ...process.env, TEAM_PLACES_OPTIONAL: "1" },
        stdio: "inherit",
        timeout: 20_000,
      },
    );
    if (result.error) {
      console.warn(
        `Team places lookup did not finish (${result.error.message}); starting with src/team-places.generated.json as it is.`,
      );
    }
  },
};

/* People's pictures (content/team/<name>/images/) are resized into public/team/
   by scripts/sync-team-media.ts. The dev server does it on start, and again
   whenever a photograph is added, changed or removed. */
const syncTeamMedia = (): Plugin => {
  const script = fileURLToPath(
    new URL("./scripts/sync-team-media.ts", import.meta.url),
  );
  const folder = fileURLToPath(new URL("./content/team/", import.meta.url));
  const run = () => {
    const result = spawnSync(process.execPath, [script], { stdio: "inherit" });
    if (result.error) {
      console.warn(
        `Team photographs were not resized (${result.error.message}).`,
      );
    }
  };

  return {
    name: "sync-team-media",
    apply: "serve",
    buildStart: run,
    configureServer(server) {
      server.watcher.add(folder);
      const onChange = (file: string) => {
        // Profiles are watched by Vite itself; this is for the pictures.
        // Matched on the path's tail: the watcher can report the root in a
        // different letter case from the one this file was loaded under.
        if (
          !/\/content\/team\/[^/]+\/images\/[^/]+\/[^/]+\.(?:jpe?g|png|webp|avif|tiff?|heic|heif)$/i.test(
            file.replaceAll("\\", "/"),
          )
        )
          return;
        run();
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", onChange);
      server.watcher.on("change", onChange);
      server.watcher.on("unlink", onChange);
    },
  };
};

export default defineConfig(({ command, isSsrBuild, mode }) => {
  const isStorybook = process.env.STORYBOOK === "true";
  const preview = process.env.VERCEL_ENV === "preview";
  const articleDirectory = fileURLToPath(
    new URL("./content/articles", import.meta.url),
  );
  const env = loadEnv(mode, process.cwd(), "VITE_");
  if (
    !isStorybook &&
    process.env.VERCEL_ENV === "production" &&
    !env.VITE_POSTHOG_KEY?.trim()
  ) {
    throw new Error(
      "VITE_POSTHOG_KEY must be set in Vercel's Production environment.",
    );
  }

  return {
    define: {
      "import.meta.env.PREVIEW": JSON.stringify(preview),
    },
    plugins: [
      ...(isStorybook
        ? []
        : [modelNameSuggestions, syncAshbyJobs, syncTeamPlaces]),
      syncTeamMedia(),
      articleCitationsPlugin(),
      {
        name: "exclude-draft-article-bodies",
        apply: "build",
        enforce: "pre",
        load(id) {
          if (
            preview ||
            !id.endsWith(".mdx") ||
            dirname(id) !== articleDirectory
          )
            return;
          const article = parseArticleMetadata(readFileSync(id, "utf8"), id);
          // The raw metadata import is separate. Prevent the eager MDX glob
          // from including a draft's components and assets in public builds.
          if (article.status === "draft") return "";
        },
      },
      {
        name: "sand-article",
        enforce: "pre",
        load(id) {
          if (!id.endsWith(".md?sand-article")) return;

          const file = id.slice(0, -"?sand-article".length);
          const manifest = join(dirname(file), "scenes.json");
          this.addWatchFile(file);
          this.addWatchFile(manifest);
          const publicationFile = join(dirname(file), "publication.json");
          this.addWatchFile(publicationFile);
          const source = readFileSync(file, "utf8");
          const scenes = JSON.parse(readFileSync(manifest, "utf8"));
          const template = "<!--{{TITLE}}-->{{ARTICLE}}";
          const references = referenceFileFor(file);
          if (existsSync(references)) this.addWatchFile(references);
          const sources = readReferences(file);
          const complete = renderPost(
            source,
            template,
            scenes,
            undefined,
            sources,
          );
          const html =
            command === "serve" || process.env.VERCEL_ENV === "preview"
              ? complete
              : renderPost(
                  source,
                  template,
                  scenes,
                  JSON.parse(readFileSync(publicationFile, "utf8")),
                  sources,
                );
          const contents = Array.from(
            html.matchAll(
              /<section[^>]* id="([^"]+)">\s*<h2>([\s\S]*?)<\/h2>/g,
            ),
            ([, id, heading]) => ({
              id,
              label: heading.replace(/<[^>]*>/g, "").replace(
                /&(amp|lt|gt|quot|#39);/g,
                (entity) =>
                  ({
                    "&amp;": "&",
                    "&lt;": "<",
                    "&gt;": ">",
                    "&quot;": '"',
                    "&#39;": "'",
                  })[entity]!,
              ),
            }),
          );

          return `export const contents = ${JSON.stringify(contents)}; export default ${JSON.stringify(html)};`;
        },
      },
      {
        ...mdxPlugin,
        transform(code, id) {
          // MDX strips query strings before filtering, so bypass custom source loaders.
          if (
            id.includes("?raw") ||
            id.includes("?sand-article") ||
            id.includes("?fabrication-article") ||
            id.includes("?cited-article")
          )
            return;
          if (typeof mdxPlugin.transform === "function") {
            return mdxPlugin.transform.call(this, code, id);
          }
        },
        enforce: "pre",
      },
      react({ include: /\.(jsx|js|tsx|ts|mdx)$/ }),
      tailwindcss(),
    ],
    resolve: { dedupe: ["react", "react-dom", "gsap", "lucide-react"] },
    server: {
      allowedHosts: ["gradiated-dev.test"],
      fs: {
        allow: [
          searchForWorkspaceRoot(process.cwd()),
          fileURLToPath(new URL("../../hardware/publishing/", import.meta.url)),
        ],
      },
      proxy: {
        "/api/": {
          changeOrigin: true,
          headers: { origin: "http://localhost:3000" },
          target: "http://127.0.0.1:3001",
        },
        "/health": "http://127.0.0.1:3001",
      },
    },
    build: {
      emptyOutDir: !isSsrBuild,
      ...(!isSsrBuild && preview
        ? {
            rolldownOptions: {
              input: ["index.html", "lectures/lecture-4/index.html"],
            },
          }
        : {}),
    },
  };
});

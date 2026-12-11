import { defineConfig } from "vitest/config";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const { articleCitationsPlugin } = createRequire(import.meta.url)(
  "../scripts/article-citations.cjs",
) as { articleCitationsPlugin(): Plugin };
const { sandArticlePlugin } = createRequire(import.meta.url)(
  "../scripts/sand-article-plugin.cjs",
) as { sandArticlePlugin(options: { complete: boolean }): Plugin };

export default defineConfig({
  root: import.meta.dirname,
  resolve: { dedupe: ["react", "react-dom", "gsap", "lucide-react"] },
  plugins: [articleCitationsPlugin(), sandArticlePlugin({ complete: false })],
  test: { include: ["*.test.ts"] },
});

import fs from "node:fs";
import path from "node:path";

import { defineConfig, mergeConfig, type Plugin } from "vite";

import base from "./vite.config";

/* The console on dummy data: MSW answers every API call in the browser, and
   scripts/demo-server.mjs holds the state the dummy grad CLI changes. */

const WORKER = path.resolve(
  import.meta.dirname,
  ".storybook/public/mockServiceWorker.js",
);

const serveWorker: Plugin = {
  name: "demo-msw-worker",
  configureServer: (server) => {
    server.middlewares.use("/mockServiceWorker.js", (_request, response) => {
      response.setHeader("content-type", "text/javascript");
      response.end(fs.readFileSync(WORKER));
    });
  },
};

export default mergeConfig(
  { ...base, server: { ...base.server, proxy: undefined } },
  defineConfig({
    plugins: [serveWorker],
    define: {
      "import.meta.env.VITE_DEMO": JSON.stringify("true"),
      "import.meta.env.VITE_GRAD_API_URL": JSON.stringify("/grad-api"),
      "import.meta.env.VITE_API_URL": "undefined",
      "import.meta.env.VITE_POSTHOG_KEY": "undefined",
      "import.meta.env.VITE_FEATURE_FLAGS": JSON.stringify(""),
      "import.meta.env.VITE_WEBSITE_URL": JSON.stringify(
        "http://localhost:5173",
      ),
    },
    server: { port: 3100 },
  }),
);

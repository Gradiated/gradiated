import { createRequire } from "node:module";
import { dirname } from "node:path";
import type { StorybookConfig } from "@storybook/react-vite";

const require = createRequire(import.meta.url);
const reactDir = dirname(require.resolve("react/package.json"));
const reactDomDir = dirname(require.resolve("react-dom/package.json"));

const config: StorybookConfig = {
  addons: ["msw-storybook-addon"],
  framework: "@storybook/react-vite",
  stories: ["../src/**/*.stories.tsx"],
  staticDirs: ["../public", "./public"],
  core: { disableTelemetry: true },
  viteFinal: (config) => {
    const existingAlias = Array.isArray(config.resolve?.alias)
      ? config.resolve.alias
      : Object.entries(config.resolve?.alias ?? {}).map(
          ([find, replacement]) => ({ find, replacement }),
        );

    return {
      ...config,
      resolve: {
        ...config.resolve,
        dedupe: [...(config.resolve?.dedupe ?? []), "react", "react-dom"],
        alias: [
          ...existingAlias,
          { find: /^react(\/.*)?$/, replacement: `${reactDir}$1` },
          { find: /^react-dom(\/.*)?$/, replacement: `${reactDomDir}$1` },
        ],
      },
      define: {
        ...config.define,
        "import.meta.env.PREVIEW": "false",
        "import.meta.env.VITE_POSTHOG_KEY": "undefined",
        "import.meta.env.VITE_API_URL": JSON.stringify(""),
        "import.meta.env.VITE_GATEWAY_URL": JSON.stringify(""),
      },
      server: { ...config.server, proxy: undefined },
    };
  },
};

export default config;

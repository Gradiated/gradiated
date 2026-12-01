import type { Preview } from "@storybook/react-vite";
import { setupWorker } from "msw/browser";
import { mswLoader } from "msw-storybook-addon/csf3";

import "../src/legacy.css";
import "../src/tailwind.css";
import "../src/styles/index.css";
import { handlers } from "../src/stories/handlers";

export const VIEWPORTS = {
  desktop: {
    name: "Desktop (1440×900)",
    styles: { width: "1440px", height: "900px" },
    type: "desktop" as const,
  },
  desktopCompact: {
    name: "Compact desktop (1100×800)",
    styles: { width: "1100px", height: "800px" },
    type: "desktop" as const,
  },
  tablet: {
    name: "Tablet (768×1024)",
    styles: { width: "768px", height: "1024px" },
    type: "tablet" as const,
  },
  mobile: {
    name: "Mobile (390×844)",
    styles: { width: "390px", height: "844px" },
    type: "mobile" as const,
  },
  mobileSmall: {
    name: "Small mobile (375×667)",
    styles: { width: "375px", height: "667px" },
    type: "mobile" as const,
  },
};

const preview: Preview = {
  parameters: {
    layout: "fullscreen",
    msw: handlers,
    viewport: {
      options: VIEWPORTS,
    },
  },
  globalTypes: {
    theme: {
      description: "Website theme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "taupe", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: "taupe",
  },
  afterEach: ({ canvasElement }) => {
    canvasElement.dataset.storyPlayed = "true";
  },
  loaders: [
    mswLoader(async () => {
      const worker = setupWorker();
      await worker.start({
        quiet: true,
        onUnhandledRequest(request, print) {
          const url = new URL(request.url);

          if (url.pathname.startsWith("/api/")) {
            print.warning();
          }
        },
      });

      return worker;
    }),
  ],
};

export default preview;

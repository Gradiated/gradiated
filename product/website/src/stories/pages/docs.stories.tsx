import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { handlers, signedInDocsHandlers } from "../handlers";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Docs",
  args: { path: "/docs/" },
};

export default meta;

export const Overview: WebsitePageStory = {};

export const OverviewMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const OverviewDark: WebsitePageStory = {
  globals: DARK_THEME,
};

export const MobileChaptersOpen: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const fab = await canvas.findByRole("button", { name: "Chapters" });

    await userEvent.click(fab);
    await expect(fab).toHaveAttribute("aria-expanded", "true");
  },
};

export const QuickstartGuest: WebsitePageStory = {
  args: { path: "/docs/quickstart/" },
};

export const QuickstartSignedIn: WebsitePageStory = {
  args: { path: "/docs/quickstart/" },
  parameters: { msw: [...signedInDocsHandlers, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByRole("button", { name: "Create API key" });
  },
};

export const QuickstartKeyCreated: WebsitePageStory = {
  args: { path: "/docs/quickstart/" },
  parameters: { msw: [...signedInDocsHandlers, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = await canvas.findByRole("button", {
      name: "Create API key",
    });

    await userEvent.click(button);
    await canvas.findByRole("button", { name: /Copy API key|Copied/ });
  },
};

export const ModelsAndPricing: WebsitePageStory = {
  args: { path: "/docs/models-pricing/" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findAllByText("Kimi K3.1 Pro");
  },
};

export const TrainingOverview: WebsitePageStory = {
  args: { path: "/docs/training/" },
};

export const TrainingApiReference: WebsitePageStory = {
  args: { path: "/docs/reference/training-api/" },
};

export const SearchWithResults: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", {
      name: "Search the docs",
    });

    await userEvent.click(trigger);

    const input = await body.findByRole("combobox");

    await userEvent.type(input, "training");
    await body.findAllByRole("option", { name: /Training/ });
  },
};

export const SearchNoResults: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", {
      name: "Search the docs",
    });

    await userEvent.click(trigger);

    const input = await body.findByRole("combobox");

    await userEvent.type(input, "zzznonexistent");
    await body.findByText('Nothing matches "zzznonexistent".');
  },
};

export const CopyPageMenuOpen: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = await canvas.findByRole("button", {
      name: "Copy",
      expanded: false,
    });

    await userEvent.click(trigger);
    await canvas.findByRole("menuitem", { name: /Copy prompt/ });
  },
};

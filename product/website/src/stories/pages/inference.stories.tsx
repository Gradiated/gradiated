import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import {
  handlers,
  modelsEmptyHandler,
  modelsErrorHandler,
  modelsLoadingHandler,
} from "../handlers";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Inference",
  args: { path: "/inference/" },
};

export default meta;

export const Default: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findAllByText("Kimi K3.1 Pro");
  },
};

export const Mobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findAllByText("Kimi K3.1 Pro");
  },
};

export const DarkTheme: WebsitePageStory = {
  globals: DARK_THEME,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findAllByText("Kimi K3.1 Pro");
  },
};

export const FlexAnthropicNode: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const anthropicTab = await canvas.findByRole("tab", {
      name: "Anthropic SDK",
    });
    const nodeTab = await canvas.findByRole("tab", { name: "Node" });
    const flexStop = await canvas.findByRole("button", { name: "Flex" });

    await userEvent.click(anthropicTab);
    await userEvent.click(nodeTab);
    await userEvent.click(flexStop);

    await expect(flexStop).toHaveAttribute("aria-pressed", "true");
  },
};

export const CatalogLoading: WebsitePageStory = {
  parameters: { msw: [modelsLoadingHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByText("Loading models");
  },
};

export const CatalogEmpty: WebsitePageStory = {
  parameters: { msw: [modelsEmptyHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByText("No models are listed.");
  },
};

export const CatalogError: WebsitePageStory = {
  parameters: { msw: [modelsErrorHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByText("The model catalog is not available.");
  },
};

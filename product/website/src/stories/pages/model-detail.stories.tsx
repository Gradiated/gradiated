import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { models } from "../../models";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const variantModel =
  models.find((model) => Boolean(model.variants?.length)) ?? models[0];
const firstPartyModel = models.find((model) => model.gradiated) ?? models[0];

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Model Detail",
  args: { path: `/models/${variantModel.slug}/` },
};

export default meta;

export const Default: WebsitePageStory = {};

export const Mobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const DarkTheme: WebsitePageStory = {
  globals: DARK_THEME,
};

export const VariantSelected: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const secondVariant = variantModel.variants?.[0];
    if (!secondVariant) return;

    const canvas = within(canvasElement);
    const tab = await canvas.findByRole("tab", { name: secondVariant.label });

    await userEvent.click(tab);
    await expect(tab).toHaveAttribute("aria-selected", "true");
  },
};

export const AlternateCodeSnippet: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const secondSnippet = variantModel.gettingStarted.snippets[1];
    if (!secondSnippet) return;

    const canvas = within(canvasElement);
    const tab = await canvas.findByRole("tab", { name: secondSnippet.label });

    await userEvent.click(tab);
    await expect(tab).toHaveAttribute("aria-selected", "true");
  },
};

export const FirstPartyModel: WebsitePageStory = {
  args: { path: `/models/${firstPartyModel.slug}/` },
};

export const FirstPartyModelMobile: WebsitePageStory = {
  args: { path: `/models/${firstPartyModel.slug}/` },
  globals: MOBILE_VIEWPORT,
};

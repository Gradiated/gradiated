import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { paperMeta } from "../../papers/meta";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const firstPaper = paperMeta[0];

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Papers",
  args: { path: "/papers/" },
};

export default meta;

export const IndexList: WebsitePageStory = {};

export const IndexGrid: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const gridButton = await canvas.findByRole("button", {
      name: "Show as card grid",
    });

    await userEvent.click(gridButton);
    await expect(gridButton).toHaveAttribute("aria-pressed", "true");
  },
};

export const IndexFilteredCategory: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const categoryButton = await canvas.findByRole("button", {
      name: /Reinforcement Learning/,
    });

    await userEvent.click(categoryButton);
    await expect(categoryButton).toHaveAttribute("aria-pressed", "true");
  },
};

export const IndexEmptySearch: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = await canvas.findByRole("searchbox", {
      name: "Search papers",
    });

    await userEvent.type(search, "zzznonexistentpaper");
    await canvas.findByText("No matching papers");
  },
};

export const IndexMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const IndexDark: WebsitePageStory = {
  globals: DARK_THEME,
};

export const Detail: WebsitePageStory = {
  args: { path: `/papers/${firstPaper.slug}/` },
};

export const DetailMobile: WebsitePageStory = {
  args: { path: `/papers/${firstPaper.slug}/` },
  globals: MOBILE_VIEWPORT,
};

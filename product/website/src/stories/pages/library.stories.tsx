import type { Meta } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Library",
  args: { path: "/library/" },
};

export default meta;

export const GridView: WebsitePageStory = {};

export const ListView: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = await canvas.findByRole("button", {
      name: "Show as a list",
    });

    await userEvent.click(toggle);
    await canvas.findByRole("button", { name: "Show as a grid" });
  },
};

export const Mobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const MobileListView: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: ListView.play,
};

export const DarkTheme: WebsitePageStory = {
  globals: DARK_THEME,
};

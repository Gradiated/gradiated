import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Handbook",
  args: { path: "/handbook/mission/" },
};

export default meta;

export const Article: WebsitePageStory = {};

export const ArticleMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const ArticleDark: WebsitePageStory = {
  globals: DARK_THEME,
};

export const MobileIndex: WebsitePageStory = {
  args: { path: "/handbook/" },
  globals: MOBILE_VIEWPORT,
};

export const MobileNavigationOpen: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const fab = await canvas.findByRole("button", {
      name: "Handbook",
      expanded: false,
    });

    await userEvent.click(fab);
    await expect(fab).toHaveAttribute("aria-expanded", "true");
  },
};

export const CompensationCalculator: WebsitePageStory = {
  args: { path: "/handbook/compensation/" },
};

export const CompensationCalculatorMobile: WebsitePageStory = {
  args: { path: "/handbook/compensation/" },
  globals: MOBILE_VIEWPORT,
};

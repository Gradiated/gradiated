import type { Meta } from "@storybook/react-vite";

import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Design System",
  args: { path: "/design" },
};

export default meta;

export const SystemPage: WebsitePageStory = {};

export const SystemPageMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const StyleGuide: WebsitePageStory = {
  args: { path: "/style/" },
};

export const StyleGuideMobile: WebsitePageStory = {
  args: { path: "/style/" },
  globals: MOBILE_VIEWPORT,
};

export const StyleGuideDark: WebsitePageStory = {
  args: { path: "/style/" },
  globals: DARK_THEME,
};

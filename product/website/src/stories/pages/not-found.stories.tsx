import type { Meta } from "@storybook/react-vite";

import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Not Found",
  args: { path: "/this-route-does-not-exist/" },
};

export default meta;

export const Default: WebsitePageStory = {};

export const Mobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const DarkTheme: WebsitePageStory = {
  globals: DARK_THEME,
};

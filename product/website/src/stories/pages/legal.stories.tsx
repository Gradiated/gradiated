import type { Meta } from "@storybook/react-vite";

import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Legal",
  args: { path: "/terms/" },
};

export default meta;

export const Terms: WebsitePageStory = {};

export const Privacy: WebsitePageStory = {
  args: { path: "/privacy/" },
};

export const AcceptableUse: WebsitePageStory = {
  args: { path: "/acceptable-use/" },
};

export const Dpa: WebsitePageStory = {
  args: { path: "/dpa/" },
};

export const Subprocessors: WebsitePageStory = {
  args: { path: "/subprocessors/" },
};

export const Sla: WebsitePageStory = {
  args: { path: "/sla/" },
};

export const PrivacyMobile: WebsitePageStory = {
  args: { path: "/privacy/" },
  globals: MOBILE_VIEWPORT,
};

export const PrivacyDark: WebsitePageStory = {
  args: { path: "/privacy/" },
  globals: DARK_THEME,
};

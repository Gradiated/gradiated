import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { team } from "../../team";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const featuredMember =
  team.find((member) => member.gallery.length > 0) ?? team[0];

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Team",
  args: { path: "/team/" },
};

export default meta;

export const Overview: WebsitePageStory = {};

export const OverviewMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const OverviewDark: WebsitePageStory = {
  globals: DARK_THEME,
};

export const ProfileBio: WebsitePageStory = {
  args: { path: featuredMember.path },
};

export const ProfileAlternateSection: WebsitePageStory = {
  args: { path: featuredMember.path },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const tabs = canvas.queryAllByRole("tab");
    if (tabs.length < 2) return;

    await userEvent.click(tabs[1]);
    await expect(tabs[1]).toHaveAttribute("aria-selected", "true");
  },
};

export const ProfileMobile: WebsitePageStory = {
  args: { path: featuredMember.path },
  globals: MOBILE_VIEWPORT,
};

import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { handlers, suggestionRateLimitedHandler } from "../handlers";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Home",
  args: { path: "/" },
};

export default meta;

export const Default: WebsitePageStory = {};

export const Mobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const DarkTheme: WebsitePageStory = {
  globals: DARK_THEME,
};

export const RailPeekProduct: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = await canvas.findByRole("link", { name: "Product" });

    await userEvent.hover(link);
    await expect(canvasElement.querySelector(".gr-rail-root")).toHaveAttribute(
      "data-peek",
      "product",
    );
  },
};

export const RailPeekCompany: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = await canvas.findByRole("link", { name: "Company" });

    await userEvent.hover(link);
    await expect(canvasElement.querySelector(".gr-rail-root")).toHaveAttribute(
      "data-peek",
      "company",
    );
  },
};

export const MobileMenuOpen: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = await canvas.findByRole("button", { name: "Open menu" });

    await userEvent.click(button);
    await expect(canvasElement.querySelector(".gr-rail-root")).toHaveAttribute(
      "data-menu",
      "true",
    );
  },
};

export const RoadmapUpvoted: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const upvote = await canvas.findByRole("button", {
      name: "Upvote Model router",
    });

    await userEvent.click(upvote);
    await expect(upvote).toHaveAttribute("aria-pressed", "true");
  },
};

export const SuggestModelNameOpen: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = await canvas.findByRole("button", {
      name: "Suggest a name for Model router",
    });

    await userEvent.click(trigger);
    await within(canvasElement.ownerDocument.body).findByRole("heading", {
      name: "Suggest a name",
    });
  },
};

export const SuggestModelNameSubmitted: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", {
      name: "Suggest a name for Model router",
    });

    await userEvent.click(trigger);

    const name = await body.findByRole("textbox", { name: "Name" });
    const reason = await body.findByRole("textbox", { name: "Why (optional)" });

    await userEvent.type(name, "Juniper");
    await userEvent.type(
      reason,
      "Matches Linden and feels grounded for a fast routing model.",
    );
    await userEvent.click(
      body.getByRole("button", { name: /Send suggestion/ }),
    );
    await body.findByRole("heading", { name: "Suggestion sent" });
  },
};

export const SuggestModelNameRateLimited: WebsitePageStory = {
  parameters: { msw: [suggestionRateLimitedHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", {
      name: "Suggest a name for Model router",
    });

    await userEvent.click(trigger);

    const name = await body.findByRole("textbox", { name: "Name" });

    await userEvent.type(name, "Juniper");
    await userEvent.click(
      body.getByRole("button", { name: /Send suggestion/ }),
    );
    await body.findByRole("alert");
  },
};

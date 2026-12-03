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

/* The reveal a peek opened: the desktop panel the sheet slides off. */
const revealFor = (canvasElement: HTMLElement, marker: string): HTMLElement => {
  const reveal = [
    ...canvasElement.querySelectorAll<HTMLElement>(".gr-rail-under"),
  ].find((under) => under.querySelector(marker));
  if (!reveal) throw new Error(`No rail reveal with ${marker}`);
  return reveal;
};

/* Product: each product heads a row — its name, then its poster — with
   what it runs beside it under a section label, and a link to the rest. */
export const RailPeekProduct: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = await canvas.findByRole("link", { name: "Product" });

    await userEvent.hover(link);
    await expect(canvasElement.querySelector(".gr-rail-root")).toHaveAttribute(
      "data-peek",
      "product",
    );

    const reveal = within(revealFor(canvasElement, ".gr-rail-under-rows"));
    await expect(reveal.getByText("Methods")).toBeInTheDocument();
    await expect(reveal.getByText("Models")).toBeInTheDocument();
    await expect(
      reveal.getByRole("link", { name: /More papers/ }),
    ).toHaveAttribute("href", "/papers/");
    await expect(
      reveal.getByRole("link", { name: /More models/ }),
    ).toHaveAttribute("href", "/models/");
    // The name and the poster are one link, not two.
    await expect(
      reveal.getAllByRole("link", { name: /^Training/ }),
    ).toHaveLength(1);
  },
};

/* Library: the two latest stories, then the papers, each under a section
   label with a link to the rest. */
export const RailPeekLibrary: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The footer links the Library too; the rail's comes first.
    const [link] = await canvas.findAllByRole("link", { name: "Library" });

    await userEvent.hover(link);
    await expect(canvasElement.querySelector(".gr-rail-root")).toHaveAttribute(
      "data-peek",
      "library",
    );

    const reveal = within(revealFor(canvasElement, ".gr-rail-under-rule"));
    await expect(reveal.getByText("Latest")).toBeInTheDocument();
    await expect(reveal.getByText("Papers")).toBeInTheDocument();
    await expect(
      reveal.getByRole("link", { name: /Read more/ }),
    ).toHaveAttribute("href", "/library/");
    await expect(
      reveal.getByRole("link", { name: /More papers/ }),
    ).toHaveAttribute("href", "/papers/");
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

/* Opening a section closes the one above it; the panel then brings the
   opened section's heading to its top, rather than leaving the reader at
   the foot of what they opened. */
export const MobileMenuOpensSectionAtTop: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole("button", { name: "Open menu" }),
    );

    const panel = canvasElement.querySelector<HTMLElement>(".gr-rail-menu");
    if (!panel) throw new Error("No menu panel");
    panel.scrollTop = panel.scrollHeight;

    const library = within(panel).getByRole("button", { name: "Library" });
    await userEvent.click(library);
    await expect(library).toHaveAttribute("aria-expanded", "true");

    const item = panel.querySelector<HTMLElement>('[data-menu-item="library"]');
    const offset =
      (item?.getBoundingClientRect().top ?? Infinity) -
      panel.getBoundingClientRect().top;
    await expect(offset).toBeLessThanOrEqual(
      parseFloat(getComputedStyle(panel).paddingTop) + 1,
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

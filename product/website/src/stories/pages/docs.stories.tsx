import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { handlers, signedInDocsHandlers } from "../handlers";
import {
  DARK_THEME,
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Docs",
  args: { path: "/docs/" },
};

export default meta;

export const Overview: WebsitePageStory = {};

export const OverviewMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const OverviewDark: WebsitePageStory = {
  globals: DARK_THEME,
};

/* On a phone the docs' pages (behind a menu button), this page's contents,
   copy and search are one bar at the foot of the screen. Anything with
   choices opens a bottom sheet; the control whose sheet is open is filled.
   Search turns the bar into its field and fills the sheet with results. */
// The bar, not the page: the phone menu has a "Docs" button of its own.
const findBar = (canvasElement: HTMLElement): Promise<HTMLElement> =>
  waitFor(() => {
    const bar = canvasElement.querySelector<HTMLElement>(".gr-doc-bar");
    if (!bar) throw new Error("No docs bar yet");
    return bar;
  });

export const MobileBarDocsOpen: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const bar = within(await findBar(canvasElement));
    const menu = bar.getByRole("button", { name: "Docs pages" });

    await userEvent.click(menu);
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    // In the document, not "visible": the sheet rises in from transparent.
    await expect(
      bar.getByRole("navigation", { name: "Docs" }),
    ).toBeInTheDocument();
    // The page being read is marked in the list.
    await expect(
      bar.getByRole("link", { name: "Overview", current: "page" }),
    ).toBeInTheDocument();
  },
};

export const MobileBarContentsOpen: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const bar = within(await findBar(canvasElement));
    const menu = bar.getByRole("button", { name: "Docs pages" });
    const contents = bar.getByRole("button", { name: "On this page" });

    await userEvent.click(menu);
    await userEvent.click(contents);
    // One sheet at a time: opening the contents puts the pages away.
    await expect(contents).toHaveAttribute("aria-expanded", "true");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(
      bar.getByRole("navigation", { name: "On this page" }),
    ).toBeInTheDocument();
  },
};

export const MobileBarSearch: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const barElement = await findBar(canvasElement);
    const bar = within(barElement);

    await userEvent.click(bar.getByRole("button", { name: "Search the docs" }));
    await expect(barElement).toHaveAttribute("data-searching", "true");

    const field = bar.getByRole("combobox", { name: "Search the docs" });
    await expect(field).toHaveFocus();
    await userEvent.type(field, "training");
    await bar.findAllByRole("option", { name: /Training/ });

    await userEvent.click(bar.getByRole("button", { name: "Close search" }));
    await expect(barElement).not.toHaveAttribute("data-searching");
  },
};

export const QuickstartGuest: WebsitePageStory = {
  args: { path: "/docs/quickstart/" },
};

export const QuickstartSignedIn: WebsitePageStory = {
  args: { path: "/docs/quickstart/" },
  parameters: { msw: [...signedInDocsHandlers, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByRole("button", { name: "Create API key" });
  },
};

export const QuickstartKeyCreated: WebsitePageStory = {
  args: { path: "/docs/quickstart/" },
  parameters: { msw: [...signedInDocsHandlers, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = await canvas.findByRole("button", {
      name: "Create API key",
    });

    await userEvent.click(button);
    await canvas.findByRole("button", { name: /Copy API key|Copied/ });
  },
};

export const ModelsAndPricing: WebsitePageStory = {
  args: { path: "/docs/models-pricing/" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findAllByText("Kimi K3.1 Pro");
  },
};

export const TrainingOverview: WebsitePageStory = {
  args: { path: "/docs/training/" },
};

export const TrainingApiReference: WebsitePageStory = {
  args: { path: "/docs/reference/training-api/" },
};

export const SearchWithResults: WebsitePageStory = {
  // The wide layout's controls, in the left column. Below the wide tier they
  // are the bar's pills (see the MobileBar stories).
  globals: DESKTOP_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", {
      name: "Search the docs",
    });

    await userEvent.click(trigger);

    const input = await body.findByRole("combobox");

    await userEvent.type(input, "training");
    await body.findAllByRole("option", { name: /Training/ });
  },
};

export const SearchNoResults: WebsitePageStory = {
  // The wide layout's controls, in the left column. Below the wide tier they
  // are the bar's pills (see the MobileBar stories).
  globals: DESKTOP_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", {
      name: "Search the docs",
    });

    await userEvent.click(trigger);

    const input = await body.findByRole("combobox");

    await userEvent.type(input, "zzznonexistent");
    await body.findByText('Nothing matches "zzznonexistent".');
  },
};

export const CopyPageMenuOpen: WebsitePageStory = {
  // The wide layout's controls, in the left column. Below the wide tier they
  // are the bar's pills (see the MobileBar stories).
  globals: DESKTOP_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = await canvas.findByRole("button", {
      name: "Copy",
      expanded: false,
    });

    await userEvent.click(trigger);
    await canvas.findByRole("menuitem", { name: /Copy prompt/ });
  },
};

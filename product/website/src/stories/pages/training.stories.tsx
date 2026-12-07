import type { Meta } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import { handlers, waitlistErrorHandler } from "../handlers";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Training",
  args: { path: "/training/" },
};

export default meta;

export const Default: WebsitePageStory = {};

export const Mobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const DarkTheme: WebsitePageStory = {
  globals: DARK_THEME,
};

export const WaitlistOpen: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const triggers = await canvas.findAllByRole("button", {
      name: /Start research/,
    });

    await userEvent.click(triggers[0]);
    await body.findByRole("heading", {
      name: "Join the post-training waitlist",
    });
  },
};

export const WaitlistOpenMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
  play: WaitlistOpen.play,
};

export const WaitlistSubmitted: WebsitePageStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const triggers = await canvas.findAllByRole("button", {
      name: /Start research/,
    });

    await userEvent.click(triggers[0]);

    await userEvent.type(
      await body.findByLabelText("Full name"),
      "Ada Lovelace",
    );
    await userEvent.type(
      await body.findByLabelText("Work email"),
      "ada@acme.dev",
    );
    await userEvent.selectOptions(
      await body.findByLabelText("How big is your company?"),
      "51-200",
    );
    await userEvent.type(
      await body.findByLabelText("Estd monthly token spend (USD)"),
      "12,000",
    );
    await userEvent.click(
      await body.findByLabelText("Trying Gradiated's post-training tools"),
    );
    await userEvent.click(body.getByRole("button", { name: "Join waitlist" }));
    await body.findByRole("heading", { name: "Thank you for your interest!" });
  },
};

export const WaitlistError: WebsitePageStory = {
  parameters: { msw: [waitlistErrorHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const triggers = await canvas.findAllByRole("button", {
      name: /Start research/,
    });

    await userEvent.click(triggers[0]);

    await userEvent.type(
      await body.findByLabelText("Full name"),
      "Ada Lovelace",
    );
    await userEvent.type(
      await body.findByLabelText("Work email"),
      "ada@acme.dev",
    );
    await userEvent.selectOptions(
      await body.findByLabelText("How big is your company?"),
      "11-50",
    );
    await userEvent.type(
      await body.findByLabelText("Estd monthly token spend (USD)"),
      "5,000",
    );
    await userEvent.click(
      await body.findByLabelText("Trying Gradiated's post-training tools"),
    );
    await userEvent.click(body.getByRole("button", { name: "Join waitlist" }));
    await body.findByRole("alert");
  },
};

import type { Meta } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import { jobs } from "../../careers";
import {
  applyErrorHandler,
  ashbyFormErrorHandler,
  ashbyFormLoadingHandler,
  handlers,
} from "../handlers";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const firstJobPath = jobs[0] ? `/careers/${jobs[0].slug}/` : "/careers/";

const fillApplicationForm = async (
  canvasElement: HTMLElement,
): Promise<void> => {
  const canvas = within(canvasElement);

  await userEvent.type(
    await canvas.findByLabelText(/Full name/),
    "Ada Lovelace",
  );
  await userEvent.type(await canvas.findByLabelText(/Email/), "ada@acme.dev");
  await userEvent.selectOptions(await canvas.findByLabelText(/Location/), "uk");
  await userEvent.type(
    await canvas.findByLabelText(/What have you built/),
    "Built a low-latency CUDA inference scheduler across multi-node GPU clusters.",
  );
  await userEvent.click(canvas.getByRole("radio", { name: "Yes" }));
  await userEvent.click(
    canvas.getByRole("button", { name: /Send application/ }),
  );
};

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Careers",
  args: { path: "/careers/" },
};

export default meta;

export const Index: WebsitePageStory = {};

export const IndexMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const IndexDark: WebsitePageStory = {
  globals: DARK_THEME,
};

export const JobDetail: WebsitePageStory = {
  args: { path: firstJobPath },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByLabelText(/Full name/);
  },
};

export const JobDetailMobile: WebsitePageStory = {
  args: { path: firstJobPath },
  globals: MOBILE_VIEWPORT,
  play: JobDetail.play,
};

export const JobApplyLoading: WebsitePageStory = {
  args: { path: firstJobPath },
  parameters: { msw: [ashbyFormLoadingHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByText("Loading the application form");
  },
};

export const JobApplyLoadFailed: WebsitePageStory = {
  args: { path: firstJobPath },
  parameters: { msw: [ashbyFormErrorHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await canvas.findByText(/The application form didn't load/);
  },
};

export const JobApplySubmitted: WebsitePageStory = {
  args: { path: firstJobPath },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await fillApplicationForm(canvasElement);
    await canvas.findByText(/Thanks, we've got your application/);
  },
};

export const JobApplySubmitError: WebsitePageStory = {
  args: { path: firstJobPath },
  parameters: { msw: [applyErrorHandler, ...handlers] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await fillApplicationForm(canvasElement);
    await canvas.findByText(/Something went wrong sending that/);
  },
};

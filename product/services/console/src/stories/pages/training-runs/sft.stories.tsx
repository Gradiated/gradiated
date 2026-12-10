import type { Meta } from "@storybook/react-vite";
import { within } from "storybook/test";

import { completedSftRun, runningRun } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = {
  ...pageMeta,
  title: "Pages/Training runs/SFT",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

const runPath = (id: string) => `/training/runs/${id}`;

export const Finished: PageStory = {
  args: { path: runPath(completedSftRun.id) },
};

export const Training: PageStory = {
  args: { path: runPath(runningRun.id) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await within(canvasElement).findByText("Compute reclaimed at step 860");
  },
};

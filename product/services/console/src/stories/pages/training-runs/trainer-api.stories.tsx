import type { Meta } from "@storybook/react-vite";

import { pausedTrainer, readyTrainer } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

// Trainer API runs: a custom loop drives a trainer from the customer's own
// code. The console lists them as interactive runs.

const meta = {
  ...pageMeta,
  title: "Pages/Training runs/Trainer API",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

const trainerPath = (id: string) => `/training/trainers/${id}`;

export const Runs: PageStory = {
  args: { path: "/training/runs?kind=interactive" },
};

export const Ready: PageStory = {
  args: { path: trainerPath(readyTrainer.id) },
};

export const Paused: PageStory = {
  args: { path: trainerPath(pausedTrainer.id) },
};

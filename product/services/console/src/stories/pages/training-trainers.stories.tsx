import type { Meta } from "@storybook/react-vite";
import { within } from "storybook/test";

import { closedTrainer, readyTrainer } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = {
  ...pageMeta,
  title: "Pages/Training trainers",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

export const Trainers: PageStory = {
  args: { path: "/training/trainers" },
};

export const Empty: PageStory = {
  args: { path: "/training/trainers" },
  parameters: { msw: gradStoryHandlers({ trainers: [] }) },
};

export const Loading: PageStory = {
  args: { path: "/training/trainers" },
  parameters: { msw: gradStoryHandlers({ loading: true }) },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole("heading", { level: 1 });
  },
};

export const ReadyTrainer: PageStory = {
  args: { path: `/training/trainers/${readyTrainer.id}` },
};

export const ClosedTrainer: PageStory = {
  args: { path: `/training/trainers/${closedTrainer.id}` },
};

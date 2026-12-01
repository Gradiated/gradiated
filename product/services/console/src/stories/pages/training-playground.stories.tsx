import type { Meta } from "@storybook/react-vite";

import { artifact, readyTrainer } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = {
  ...pageMeta,
  title: "Pages/Training playground",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

export const Default: PageStory = {
  args: { path: "/training/playground" },
};

export const FromArtifact: PageStory = {
  args: {
    path: `/training/playground?artifact=${encodeURIComponent(artifact.id)}`,
  },
};

export const FromCheckpointCompare: PageStory = {
  args: {
    path: `/training/playground?checkpoint=${encodeURIComponent(readyTrainer.lastCheckpoint ?? "")}&compare=1`,
  },
};

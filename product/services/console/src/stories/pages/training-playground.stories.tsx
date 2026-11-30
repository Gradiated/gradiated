import type { Meta } from "@storybook/react-vite";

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

export const CompareMode: PageStory = {
  args: { path: "/training/playground?compare=1" },
};

export const CheckpointPreselected: PageStory = {
  args: { path: "/training/playground?checkpoint=ckpt_trn_ready_120" },
};

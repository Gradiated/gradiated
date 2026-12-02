import type { Meta } from "@storybook/react-vite";

import { artifact } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = {
  ...pageMeta,
  title: "Pages/Training artifacts",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

export const List: PageStory = {
  args: { path: "/training/artifacts" },
};

export const Detail: PageStory = {
  args: { path: `/training/artifacts/${encodeURIComponent(artifact.id)}` },
};

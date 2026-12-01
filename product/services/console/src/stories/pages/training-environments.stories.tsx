import type { Meta } from "@storybook/react-vite";

import { environments } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = {
  ...pageMeta,
  title: "Pages/Training environments",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

export const List: PageStory = {
  args: { path: "/training/environments" },
};

export const Detail: PageStory = {
  args: {
    path: `/training/environments/${environments[0]!.name}@${environments[0]!.version}`,
  },
};

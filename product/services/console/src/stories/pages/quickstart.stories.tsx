import type { Meta } from "@storybook/react-vite";

import { gradHandlers } from "@/stories/grad-handlers";
import { acmeAdmin, handlersFor } from "@/stories/handlers";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = { ...pageMeta, title: "Pages/Quickstart" } satisfies Meta<
  typeof Page
>;

export default meta;

export const Default: PageStory = {
  args: { path: "/quickstart" },
  parameters: {
    msw: [...gradHandlers(), ...handlersFor(acmeAdmin)],
  },
};

export const InProgress: PageStory = {
  args: { path: "/quickstart" },
  parameters: {
    msw: [
      ...gradHandlers(),
      ...handlersFor({
        ...acmeAdmin,
        organizations: acmeAdmin.organizations.map((org) => ({
          ...org,
          completed_actions: {
            cli_login: "2026-09-01T12:00:00.000Z",
            cli_datasets_import: "2026-09-01T12:02:00.000Z",
          },
        })),
      }),
    ],
  },
};

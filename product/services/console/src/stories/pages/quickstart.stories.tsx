import type { Meta } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";

import { gradHandlers } from "@/stories/grad-handlers";
import { acmeAdmin, handlersFor } from "@/stories/handlers";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import {
  GRAD,
  wire,
  yodaDataset,
  yodaRun,
  yodaTask,
} from "@/stories/quickstart-fixtures";

const meta = { ...pageMeta, title: "Pages/Quickstart" } satisfies Meta<
  typeof Page
>;

export default meta;

const progress = ({
  dataset = false,
  run,
  deployed = false,
}: {
  dataset?: boolean;
  run?: "running" | "completed";
  deployed?: boolean;
}) => [
  http.get(`${GRAD}/datasets`, () =>
    wire({ data: dataset ? [yodaDataset] : [], nextCursor: null }),
  ),
  http.get(`${GRAD}/runs`, () =>
    wire({ data: run ? [yodaRun(run)] : [], nextCursor: null }),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json({ data: deployed ? [yodaTask] : [], next_cursor: null }),
  ),
  ...gradHandlers(),
  ...handlersFor(acmeAdmin),
];

export const Start: PageStory = {
  args: { path: "/quickstart" },
  parameters: { msw: progress({}) },
};

export const Training: PageStory = {
  args: { path: "/quickstart" },
  parameters: { msw: progress({ dataset: true, run: "running" }) },
};

export const Trained: PageStory = {
  args: { path: "/quickstart" },
  parameters: { msw: progress({ dataset: true, run: "completed" }) },
};

export const Deployed: PageStory = {
  args: { path: "/quickstart" },
  parameters: {
    msw: progress({ dataset: true, run: "completed", deployed: true }),
  },
};

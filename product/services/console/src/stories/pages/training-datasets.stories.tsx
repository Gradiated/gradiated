import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { datasets, imports } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";

const meta = {
  ...pageMeta,
  title: "Pages/Training datasets",
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

const datasetPath = "/training/datasets/support-traces";
const syncHistory = gradStoryHandlers({
  datasets: datasets.map((dataset) =>
    dataset.name === "support-traces"
      ? { ...dataset, recordCount: 2 }
      : dataset,
  ),
  imports: imports.map((job) => {
    const updated = job.datasetVersion === 2 ? 1 : 0;
    const added = 1 - updated;

    return {
      ...job,
      source: {
        kind: "provider",
        provider: "langfuse",
        source_id: "src_langfuse",
      },
      connector: "langfuse",
      importedCount: added,
      droppedCount: 0,
      dropReasons: [],
      sync: {
        ...imports[0]!.sync!,
        fetched_traces: added,
        fetched_scores: updated,
        new_rows: added,
        updated_rows: updated,
      },
    };
  }),
});

export const Datasets: PageStory = { args: { path: "/training/datasets" } };

export const Empty: PageStory = {
  args: { path: "/training/datasets" },
  parameters: { msw: gradStoryHandlers({ datasets: [] }) },
};

export const PushDataset: PageStory = {
  args: { path: "/training/datasets" },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await userEvent.click(
      await within(canvasElement).findByRole("button", {
        name: "Push dataset",
      }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await body.findByText(/grad datasets push/);
  },
};

export const Records: PageStory = { args: { path: datasetPath } };

export const RecordTrajectory: PageStory = {
  args: { path: datasetPath },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const firstRow = await within(canvasElement).findByText(
      /charged twice for our Pro workspace/,
    );
    await userEvent.click(firstRow);
    await within(canvasElement).findByText(/Lookup subscription/);
    await within(canvasElement).findByText(/Issue refund/);
  },
};

export const Versions: PageStory = {
  args: { path: `${datasetPath}?tab=versions` },
  parameters: { msw: syncHistory },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    const feedback = await canvas.findByRole("row", { name: /v2/ });
    const append = await canvas.findByRole("row", { name: /v3/ });
    await within(feedback).findByText("0 new, 1 updated");
    await within(append).findByText("1 new, 0 updated");
    await within(feedback).findByRole("cell", { name: "1" });
    await within(append).findByRole("cell", { name: "2" });
  },
};

export const Sources: PageStory = {
  args: { path: `${datasetPath}?tab=sources` },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await within(canvasElement).findByText(/personal API key was revoked/);
  },
};

export const AddSource: PageStory = {
  args: { path: `${datasetPath}?tab=sources` },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "Add source" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("button", { name: /Langfuse/ }),
    );
    await body.findByRole("radio", { name: /langfuse/ });
    await userEvent.click(body.getByRole("button", { name: "Continue" }));
    await body.findByText("Only traces with feedback");
  },
};

export const AddSourceNewIntegration: PageStory = {
  args: { path: `${datasetPath}?tab=sources` },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "Add source" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("button", { name: /LangSmith/ }),
    );
    await body.findByLabelText("API key");
  },
};

export const Imports: PageStory = {
  args: { path: `${datasetPath}?tab=imports` },
  parameters: { msw: syncHistory },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    const syncs = await canvas.findAllByText("Langfuse sync");
    await expect(syncs).toHaveLength(3);
    const feedback = await canvas.findByRole("row", { name: /v2/ });
    const append = await canvas.findByRole("row", { name: /v3/ });
    await expect(
      within(feedback)
        .getAllByRole("cell")
        .slice(2, 4)
        .map((cell) => cell.textContent),
    ).toEqual(["0", "1"]);
    await expect(
      within(append)
        .getAllByRole("cell")
        .slice(2, 4)
        .map((cell) => cell.textContent),
    ).toEqual(["1", "0"]);
  },
};

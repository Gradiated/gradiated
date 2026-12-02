import type { Meta } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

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
};

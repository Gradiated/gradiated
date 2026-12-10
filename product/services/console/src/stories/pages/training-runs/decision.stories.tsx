import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { runModelId } from "@/lib/grad/run-report";
import {
  DECISION_BUNDLE,
  decisionDone,
  decisionFailed,
  decisionTraining,
  deployedHandlers,
  handlers,
  runPath,
} from "@/stories/model-run-fixtures";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import { decisionExamples } from "@/stories/run-report-fixtures";

const meta = {
  ...pageMeta,
  title: "Pages/Training runs/Decision",
  parameters: {
    msw: handlers({
      [decisionDone.id]: decisionExamples(90),
    }),
  },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

export const Finished: PageStory = {
  args: { path: runPath(decisionDone) },
};

/** Deployed as the support-triage Model, not yet in production. */
export const Deployed: PageStory = {
  args: { path: runPath(decisionDone) },
  parameters: {
    msw: [
      ...deployedHandlers(
        DECISION_BUNDLE,
        { format: "decision_bundle", questions: {} },
        false,
        runModelId(decisionDone),
      ),
      ...handlers({ [decisionDone.id]: decisionExamples(90) }),
    ],
  },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole("button", { name: "Deployed" }),
    );

    const body = within(canvasElement.ownerDocument.body);
    const dialog = await body.findByRole("dialog");
    await expect(dialog).toHaveTextContent(
      "example/support-triage/2026-12-03-1",
    );

    await userEvent.keyboard("{Escape}");
  },
};

export const ManyExamples: PageStory = {
  args: { path: runPath(decisionDone) },
  parameters: { msw: handlers({ [decisionDone.id]: decisionExamples(500) }) },
};

export const FewExamples: PageStory = {
  args: { path: runPath(decisionDone) },
  parameters: { msw: handlers({ [decisionDone.id]: decisionExamples(4) }) },
};

export const Training: PageStory = {
  args: { path: runPath(decisionTraining) },
};

export const Failed: PageStory = {
  args: { path: runPath(decisionFailed) },
};

export const ExampleOpen: PageStory = {
  args: { path: runPath(decisionDone) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const [first] = await within(canvasElement).findAllByRole(
      "button",
      {
        name: "I was charged twice for the November invoice. Please refund the duplicate.",
      },
      { timeout: 5000 },
    );
    await userEvent.click(first!);
    await within(canvasElement.ownerDocument.body).findByText(
      "Predicted answer",
    );
  },
};

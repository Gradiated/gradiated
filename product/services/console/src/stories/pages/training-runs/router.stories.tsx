import type { Meta } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import { runModelId } from "@/lib/grad/run-report";
import {
  deployedHandlers,
  handlers,
  ROUTER_BUNDLE,
  routerDone,
  routerFailed,
  routerFew,
  routerOld,
  routerThree,
  routerTraining,
  routerWide,
  runPath,
} from "@/stories/model-run-fixtures";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import {
  ROUTER_CANDIDATES,
  ROUTER_FALLBACK,
  routerExamples,
} from "@/stories/run-report-fixtures";

const meta = {
  ...pageMeta,
  title: "Pages/Training runs/Router",
  parameters: {
    msw: handlers({
      [routerDone.id]: routerExamples(120),
      [routerFew.id]: routerExamples(6),
    }),
  },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

export const Finished: PageStory = {
  args: { path: runPath(routerDone) },
};

/** Deployed as the chat-router Model and promoted to production. */
export const Deployed: PageStory = {
  args: { path: runPath(routerDone) },
  parameters: {
    msw: [
      ...deployedHandlers(
        ROUTER_BUNDLE,
        {
          format: "router_bundle",
          candidates: ROUTER_CANDIDATES,
          fallback_model: ROUTER_FALLBACK,
        },
        true,
        runModelId(routerDone),
      ),
      ...handlers({ [routerDone.id]: routerExamples(120) }),
    ],
  },
};

export const ManyExamples: PageStory = {
  args: { path: runPath(routerDone) },
  parameters: { msw: handlers({ [routerDone.id]: routerExamples(500) }) },
};

/** The console deploys before grad is upgraded: grad answers 404 route_not_found for the examples. */
export const OnGradWithoutExamples: PageStory = {
  tags: ["request-failure"],
  args: { path: runPath(routerDone) },
  parameters: { msw: handlers({}, { noExamplesEndpoint: true }) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await within(canvasElement).findByText(/This run recorded no examples\./);
  },
};

export const ThreeModels: PageStory = {
  args: { path: runPath(routerThree) },
};

/** Scores far outside 0–1 and costs from $0.0002 to $2: the chart fits any scale. */
export const WideRange: PageStory = {
  args: { path: runPath(routerWide) },
};

export const FewExamples: PageStory = {
  args: { path: runPath(routerFew) },
};

export const NoReportData: PageStory = {
  args: { path: runPath(routerOld) },
};

export const Training: PageStory = {
  args: { path: runPath(routerTraining) },
};

export const Failed: PageStory = {
  args: { path: runPath(routerFailed) },
};

export const ExampleOpen: PageStory = {
  args: { path: runPath(routerDone) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const [first] = await within(canvasElement).findAllByRole(
      "button",
      {
        name: "Write a SQL query for monthly revenue by plan, excluding refunded invoices.",
      },
      { timeout: 5000 },
    );
    await userEvent.click(first!);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole(
      "dialog",
    );
    await within(dialog).findByText("Predicted score");
  },
};

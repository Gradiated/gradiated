import type { Meta } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { userEvent, within } from "storybook/test";

import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import { acmeAdmin, acmeMember, handlersFor } from "@/stories/handlers";

const meta = { ...pageMeta, title: "Pages/Settings" } satisfies Meta<
  typeof Page
>;

export default meta;

export const Workspace: PageStory = {
  args: { path: "/settings/workspace" },
  parameters: { nameField: "Workspace name" },
};
export const Integrations: PageStory = {
  args: { path: "/settings/workspace/integrations" },
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    // The failing reason is in a tooltip; the status badge shows.
    await canvas.findByText("Failing");
    await canvas.findByText("Manage on GitHub");
    await canvas.findByText("#ext-acme-gradiated");
  },
};
export const AddIntegration: PageStory = {
  args: { path: "/settings/workspace/integrations" },
  parameters: { msw: gradStoryHandlers() },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await userEvent.click(
      await within(canvasElement).findByRole("button", {
        name: "Add integration",
      }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("button", { name: /Weights & Biases/ }),
    );
    await body.findByLabelText("API key");
  },
};
// The list said nothing used `hf`, but a source started using it before the
// delete: the main API refuses with 409 and the grad sources that use it.
export const DeleteIntegrationInUse: PageStory = {
  args: { path: "/settings/workspace/integrations" },
  tags: ["request-failure"],
  parameters: {
    msw: [
      http.delete("/api/v1/workspaces/:workspaceId/integrations/:name", () =>
        HttpResponse.json(
          {
            type: "about:blank",
            status: 409,
            code: "integration_in_use",
            detail: "Integration 'hf' is used by sources src_hf (support-hf).",
            used_by: {
              count: 1,
              sources: [{ id: "src_hf", dataset: "support-hf" }],
              imports: [],
              runs: [],
            },
          },
          { status: 409 },
        ),
      ),
      ...gradStoryHandlers(),
    ],
  },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    // `hf` is the one integration the list says nothing uses.
    await userEvent.click(
      await canvas.findByRole("button", { name: "Actions for hf" }),
    );
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole("menuitem", {
        name: /Delete/,
      }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("button", { name: "Delete integration" }),
    );
    await body.findByText(/in use: 1 source/);
  },
};
export const Organization: PageStory = {
  args: { path: "/settings/organization" },
  parameters: { nameField: "Organization name", msw: handlersFor(acmeAdmin) },
};
export const OrganizationMobile: PageStory = {
  args: { path: "/settings/organization" },
  parameters: { nameField: "Organization name", msw: handlersFor(acmeAdmin) },
  tags: ["mobile"],
};
export const Members: PageStory = {
  args: { path: "/settings/members" },
  parameters: { members: true, msw: handlersFor(acmeAdmin) },
};
export const MembersMobile: PageStory = {
  args: { path: "/settings/members" },
  parameters: { members: true, msw: handlersFor(acmeAdmin) },
  tags: ["mobile"],
};
export const MembersAsMember: PageStory = {
  args: { path: "/settings/members" },
  parameters: { members: true, msw: handlersFor(acmeMember) },
};
export const MemberActions: PageStory = {
  args: { path: "/settings/members" },
  parameters: {
    members: true,
    memberActions: "sam@acme.com",
    msw: handlersFor(acmeAdmin),
  },
};
export const InviteMembers: PageStory = {
  args: { path: "/settings/members" },
  parameters: { members: true, invite: true, msw: handlersFor(acmeAdmin) },
};

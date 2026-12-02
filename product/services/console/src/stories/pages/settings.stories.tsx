import type { Meta } from "@storybook/react-vite";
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
    await within(canvasElement).findByText(/personal API key was revoked/);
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

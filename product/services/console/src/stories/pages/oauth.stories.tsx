import type { Meta } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import {
  oauthConsentHandlers,
  oauthConsentQuery,
  oauthDeviceHandlers,
  oauthIncompleteQuickstartUser,
  oauthOrganizationsUser,
  oauthSameNameUser,
  oauthSingleWorkspaceWorkspaces,
  oauthSuspendedUser,
} from "@/stories/handlers";
import { gradHandlers } from "@/stories/grad-handlers";

const meta = { ...pageMeta, title: "Pages/OAuth consent" } satisfies Meta<
  typeof Page
>;

export default meta;

const path = `/oauth/consent?${oauthConsentQuery}`;

export const Consent: PageStory = {
  args: { path },
  parameters: { msw: oauthConsentHandlers() },
};

export const WorkspacesAcrossOrganizations: PageStory = {
  args: { path },
  parameters: { msw: oauthConsentHandlers(oauthOrganizationsUser) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("heading", { level: 1 }, { timeout: 10000 });
    await userEvent.click(
      await canvas.findByRole("combobox", { name: "Workspace" }),
    );

    const body = within(canvasElement.ownerDocument.body);
    const groups = await body.findAllByRole("group");
    await expect(groups).toHaveLength(2);
    await expect(
      within(groups[0]!).getByText("Example organization"),
    ).toBeVisible();
    await expect(within(groups[1]!).getByText("Acme")).toBeVisible();
  },
};

export const OrganizationsSharingAName: PageStory = {
  args: { path },
  parameters: { msw: oauthConsentHandlers(oauthSameNameUser) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("heading", { level: 1 }, { timeout: 10000 });
    await userEvent.click(
      await canvas.findByRole("combobox", { name: "Workspace" }),
    );

    const groups = await within(canvasElement.ownerDocument.body).findAllByRole(
      "group",
    );
    await expect(
      groups.map((group) => group.firstElementChild?.textContent),
    ).toEqual(["Acme (acme)", "Acme (acme-labs)", "Acme (acme)"]);
  },
};

export const NoUsableWorkspace: PageStory = {
  args: { path },
  parameters: { msw: oauthConsentHandlers(oauthSuspendedUser) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText(
      "You have no workspace this application can use.",
      {},
      { timeout: 10000 },
    );
    await expect(canvas.getByRole("button", { name: "Allow" })).toBeDisabled();
  },
};

export const DeviceApproved: PageStory = {
  args: { path: "/oauth/device?user_code=BCDF-GHJK" },
  parameters: { msw: oauthDeviceHandlers() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Allow" }, { timeout: 10000 }),
    );
    await canvas.findByRole("heading", { name: "grad CLI is connected" });
    await expect(
      canvas.getByRole("link", { name: "Go to console" }),
    ).toBeVisible();
  },
};

export const DeviceSingleWorkspaceWaitsForAllow: PageStory = {
  args: { path: "/oauth/device?user_code=BCDF-GHJK" },
  parameters: {
    msw: oauthDeviceHandlers(undefined, oauthSingleWorkspaceWorkspaces),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const allow = await canvas.findByRole(
      "button",
      { name: "Allow" },
      { timeout: 10000 },
    );
    // Opening the link must not approve on its own.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await expect(
      canvas.queryByRole("heading", { name: "grad CLI is connected" }),
    ).toBeNull();
    await userEvent.click(allow);
    await canvas.findByRole("heading", { name: "grad CLI is connected" });
  },
};

export const DeviceApprovedToQuickstart: PageStory = {
  args: { path: "/oauth/device?user_code=BCDF-GHJK" },
  parameters: {
    msw: [
      ...gradHandlers(),
      ...oauthDeviceHandlers(
        oauthIncompleteQuickstartUser,
        oauthSingleWorkspaceWorkspaces,
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Allow" }, { timeout: 10000 }),
    );
    await canvas.findByRole(
      "heading",
      { name: "Quickstart guide" },
      { timeout: 10000 },
    );
    const completed = await canvas.findAllByText("Completed");
    await expect(completed.length).toBeGreaterThanOrEqual(2);
  },
};

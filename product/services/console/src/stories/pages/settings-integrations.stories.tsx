import type { Meta } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, userEvent, waitFor, within } from "storybook/test";

import type {
  EngineerOnboarding,
  GithubInstallation,
} from "@/api/engineer-onboarding";
import type { Integration } from "@/lib/grad/integrations";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { acmeMember, twoOrganizationAdmin } from "@/stories/handlers";
import {
  acmeInstallation,
  invitedSlack,
  noRepositories,
  notStarted,
} from "@/stories/onboarding-handlers";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import { useWorkspaceSelection } from "@/store/workspace-selection";

const meta = {
  ...pageMeta,
  title: "Pages/Settings/Integrations",
} satisfies Meta<typeof Page>;

export default meta;

const args = { path: "/settings/workspace/integrations" };

const organizationPath = "/api/v1/organizations/:organizationId";

const recordedAcme = {
  id: 4201,
  account: "acme",
  repository_selection: "selected" as const,
};

// Invited before the screenshot clock (2026-10-02), so Resend is available.
const slack = { ...invitedSlack, invited_at: "2026-09-01T10:00:00.000Z" };

const connected: EngineerOnboarding = {
  ...notStarted,
  slack,
  github_installations: [recordedAcme],
  contact_channel: "slack",
  submitted_at: "2026-09-01T10:30:00.000Z",
};

interface Scenario {
  onboarding?: EngineerOnboarding;
  /** What the admin's GitHub account can see. */
  installations?: GithubInstallation[];
  /** No GitHub account linked. */
  unlinked?: boolean;
  integrations?: readonly Integration[];
}

// Earlier handlers win.
const integrationsHandlers = ({
  onboarding = connected,
  installations = [acmeInstallation()],
  unlinked = false,
  integrations,
}: Scenario = {}) => {
  let state = onboarding;
  const installationId = (value: unknown) => Number(value);

  return [
    http.get(`${organizationPath}/engineer-onboarding`, () =>
      HttpResponse.json(state),
    ),
    http.get(`${organizationPath}/github-installations`, () =>
      HttpResponse.json(
        unlinked
          ? { status: "authorization_required", installations: [] }
          : {
              status: installations.length ? "installed" : "not_installed",
              installations,
            },
      ),
    ),
    http.put(
      `${organizationPath}/github-installations/:installationId`,
      ({ params }) => {
        const found = installations.find(
          (item) => item.id === installationId(params.installationId),
        );
        if (!found)
          return HttpResponse.json(
            {
              type: "about:blank",
              status: 409,
              code: "github_installation_unverified",
              detail: "GitHub did not confirm the selected installation.",
            },
            { status: 409 },
          );
        state = {
          ...state,
          github_installations: [
            ...state.github_installations.filter(
              (item) => item.id !== found.id,
            ),
            {
              id: found.id,
              account: found.account,
              repository_selection: found.repository_selection,
            },
          ],
        };
        return HttpResponse.json(state);
      },
    ),
    http.delete(
      `${organizationPath}/github-installations/:installationId`,
      ({ params }) => {
        state = {
          ...state,
          github_installations: state.github_installations.filter(
            (item) => item.id !== installationId(params.installationId),
          ),
        };
        return HttpResponse.json(state);
      },
    ),
    http.post("/api/auth/link-social", () =>
      HttpResponse.json({
        url: "https://github.com/login/oauth/authorize?client_id=storybook&state=storybook",
        redirect: false,
      }),
    ),
    http.post(`${organizationPath}/slack-invitations`, async ({ request }) => {
      const body = (await request.json()) as {
        email: string;
        channel_name?: string;
      };
      const channel = state.slack?.channel_name ?? body.channel_name;
      state = {
        ...state,
        slack: {
          ...invitedSlack,
          ...(channel ? { channel_name: channel } : {}),
          invited_email: body.email,
          invited_at: new Date().toISOString(),
        },
      };
      return HttpResponse.json({
        channel_id: invitedSlack.channel_id,
        channel_name: state.slack!.channel_name,
        email: body.email,
        status: "invited",
      });
    }),
    ...gradStoryHandlers(integrations ? { integrations } : {}),
  ];
};

const scenario = (options?: Scenario) => ({
  msw: integrationsHandlers(options),
});

const section = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).findByRole("region", { name });

export const Overview: PageStory = {
  args,
  parameters: scenario(),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("Manage on GitHub");
    await canvas.findByText("acme/eval-harness");
    await canvas.findByText(/Invite sent to alex@acme.com/);
    await canvas.findByRole("heading", { name: "Workspace" });
    // A failing integration shows why, inline.
    await canvas.findByText(/personal API key was revoked/);
    await expect(canvas.queryByText(/Phoenix/)).toBeNull();
  },
};

export const OverviewMobile: PageStory = {
  ...Overview,
  tags: ["mobile"],
};

export const GithubNotConnected: PageStory = {
  args,
  parameters: scenario({
    onboarding: { ...connected, github_installations: [] },
    installations: [],
  }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByRole("button", { name: /Install GitHub app/ });
    await expect(canvas.queryByRole("link", { name: /Set up/ })).toBeNull();
  },
};

export const GithubInstalling: PageStory = {
  args,
  parameters: scenario({
    onboarding: { ...connected, github_installations: [] },
    installations: [],
  }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    // The story cannot follow the GitHub popup; it only opens it.
    window.open = () => null;
    await userEvent.click(
      await canvas.findByRole("button", { name: /Install GitHub app/ }),
    );
    await canvas.findByText("Waiting for GitHub…");
    await canvas.findByRole("button", { name: /Open GitHub again/ });
  },
};

// Installed on GitHub (here, earlier in onboarding) but not connected yet.
export const GithubConnect: PageStory = {
  args,
  parameters: scenario({
    onboarding: { ...connected, github_installations: [] },
  }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Connect acme" }),
    );
    await canvas.findByRole("button", { name: "Disconnect" });
    await canvas.findByRole("button", {
      name: /Connect another GitHub account/,
    });
  },
};

// Installing on another account never connects the one already showing.
export const GithubInstallAnother: PageStory = {
  args,
  parameters: scenario({
    onboarding: { ...connected, github_installations: [] },
  }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByRole("button", { name: "Connect acme" });
    window.open = () => null;
    const another = await canvas.findByRole("button", {
      name: "Install on another GitHub account",
    });
    await userEvent.click(another);
    // GitHub opened: the install request has finished.
    await waitFor(() => expect(another).toBeEnabled());
    await settle(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: "Disconnect" }),
    ).toBeNull();
    await canvas.findByText("Not connected");
  },
};

export const GithubNoRepositories: PageStory = {
  args,
  parameters: scenario({ installations: [noRepositories] }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("No repositories");
    await canvas.findByRole("link", { name: "Choose repositories" });
  },
};

export const GithubUnlinked: PageStory = {
  args,
  parameters: scenario({ unlinked: true }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("Can't verify");
    await canvas.findByRole("button", { name: "Link GitHub account" });
  },
};

export const GithubDisconnect: PageStory = {
  args,
  parameters: scenario(),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Disconnect" }),
    );
    const dialog = within(
      await within(canvasElement.ownerDocument.body).findByRole("dialog"),
    );
    await dialog.findByText(/stays installed on GitHub/);
    await userEvent.click(
      await dialog.findByRole("button", { name: "Disconnect" }),
    );
    await canvas.findByText("Not connected");
    await canvas.findByRole("button", { name: "Connect acme" });
  },
};

export const SlackNotInvited: PageStory = {
  args,
  parameters: scenario({ onboarding: { ...connected, slack: null } }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText(/in Slack Connect and invite you/);
    const send = await canvas.findByRole("button", { name: "Send invite" });
    await waitFor(() => expect(send).toBeEnabled());
  },
};

export const SlackSendInvite: PageStory = {
  args,
  parameters: scenario({ onboarding: { ...connected, slack: null } }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    const send = await canvas.findByRole("button", { name: "Send invite" });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    // The signed-in admin's email.
    await canvas.findByText(/Invite sent to alex@example.invalid/);
    await canvas.findByRole("button", { name: /Resend in \d+s/ });
  },
};

// The channel exists, but its invitation never went out.
export const SlackInviteNotSent: PageStory = {
  args,
  parameters: scenario({
    onboarding: {
      ...connected,
      slack: { ...slack, status: "pending" },
    },
  }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("Invite not sent");
    await canvas.findByRole("button", { name: "Send invite" });
  },
};

export const SlackInviteSent: PageStory = {
  args,
  parameters: scenario(),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("Invite sent");
    await canvas.findByRole("button", { name: "Resend invite" });
  },
};

export const ProvidersDisconnected: PageStory = {
  args,
  parameters: scenario({ integrations: [] }),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const workspace = within(await section(canvasElement, "Workspace"));
    await workspace.findByRole("button", { name: "Connect Langfuse" });
    await workspace.findByRole("button", { name: "Connect MLflow" });
    await expect(workspace.queryByText("No integrations yet")).toBeNull();
    await expect(workspace.queryByText(/Actions for/)).toBeNull();
  },
};

export const ProvidersConnected: PageStory = {
  args,
  parameters: scenario(),
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const workspace = within(await section(canvasElement, "Workspace"));
    await workspace.findByRole("button", { name: "Actions for langfuse" });
    await workspace.findByRole("button", {
      name: "Connect another Langfuse account",
    });
    await workspace.findByText("Failing");
  },
};

const openConnect = async (canvasElement: HTMLElement, name: string) => {
  await settle(canvasElement);
  await userEvent.click(
    await within(canvasElement).findByRole("button", {
      name: `Connect ${name}`,
    }),
  );
  const body = within(canvasElement.ownerDocument.body);
  const dialog = within(await body.findByRole("dialog"));
  await dialog.findByRole("heading", { name: `Connect ${name}` });
  return { body, dialog };
};

export const ConnectModal: PageStory = {
  args,
  parameters: scenario(),
  play: async ({ canvasElement }) => {
    const { dialog } = await openConnect(canvasElement, "LangSmith");
    await dialog.findByLabelText("API endpoint (optional)");
    await dialog.findByLabelText("API key");
    await dialog.findByRole("link", { name: /LangSmith setup guide/ });
  },
};

export const ConnectModalConnected: PageStory = {
  args,
  parameters: scenario(),
  play: async ({ canvasElement }) => {
    const { body, dialog } = await openConnect(
      canvasElement,
      "Weights & Biases",
    );
    await userEvent.type(await dialog.findByLabelText("API key"), "wandb-key");
    await userEvent.click(
      await dialog.findByRole("button", { name: "Connect and test" }),
    );
    await body.findByText("Connected Weights & Biases as wandb");
  },
};

// Saved, but the provider refused the key: the form stays open to retry.
export const ConnectModalTestFailed: PageStory = {
  args,
  parameters: {
    msw: [
      http.post("/grad-api/v1/integrations/:name/test", ({ params }) =>
        HttpResponse.json({
          id: "int_0000000000000000000000ff",
          workspace_id: "00000000-0000-4000-8000-000000000002",
          name: String(params.name),
          provider: "wandb",
          host: "https://api.wandb.ai",
          status: "failing",
          last_error: "W&B returned 401: invalid API key.",
          last_checked_at: "2026-11-26T12:00:05Z",
          used_by: { count: 0, sources: [], imports: [], runs: [] },
          created_at: "2026-11-26T12:00:00Z",
          updated_at: "2026-11-26T12:00:05Z",
        }),
      ),
      ...integrationsHandlers(),
    ],
  },
  play: async ({ canvasElement }) => {
    const { dialog } = await openConnect(canvasElement, "Weights & Biases");
    await userEvent.type(await dialog.findByLabelText("API key"), "wrong-key");
    await userEvent.click(
      await dialog.findByRole("button", { name: "Connect and test" }),
    );
    await dialog.findByText(/invalid API key/);
    await dialog.findByRole("button", { name: "Retry connection" });
  },
};

// The list said nothing used `hf`, but a source started using it before the
// delete: the main API refuses with 409 and the grad sources that use it.
export const DeleteIntegrationInUse: PageStory = {
  args,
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
      ...integrationsHandlers(),
    ],
  },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    // `hf` is the one integration the list says nothing uses.
    await userEvent.click(
      await canvas.findByRole("button", { name: "Actions for hf" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("menuitem", { name: /Delete/ }),
    );
    await userEvent.click(
      await body.findByRole("button", { name: "Delete integration" }),
    );
    await body.findByText(/in use: 1 source/);
  },
};

export const AsMember: PageStory = {
  args,
  parameters: {
    msw: [
      http.get("/api/v1/me", () => HttpResponse.json(acmeMember)),
      ...integrationsHandlers(),
    ],
  },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText(/Organization admins manage the GitHub app/);
    await canvas.findByText("Langfuse");
    await expect(
      canvas.queryByRole("button", { name: "Connect Langfuse" }),
    ).toBeNull();
  },
};

// An install started for one organization must not connect to the next one.
export const SwitchOrganization: PageStory = {
  args,
  beforeEach: () => useWorkspaceSelection.getState().reset(),
  parameters: {
    msw: [
      http.get("/api/v1/me", () => HttpResponse.json(twoOrganizationAdmin)),
      ...integrationsHandlers({
        onboarding: { ...connected, github_installations: [] },
        installations: [],
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    window.open = () => null;
    await userEvent.click(
      await canvas.findByRole("button", { name: /Install GitHub app/ }),
    );
    await canvas.findByText("Waiting for GitHub…");

    await userEvent.click(
      await canvas.findByRole("button", { name: "Account menu" }),
    );
    await userEvent.hover(
      await body.findByRole("menuitem", { name: "Change organization" }),
    );
    await userEvent.click(
      await body.findByRole("menuitem", { name: /Acme Labs/ }),
    );
    await canvas.findByText("Shared by every workspace in Acme Labs.");
    await canvas.findByRole("button", { name: /Install GitHub app/ });
    await expect(canvas.queryByText("Waiting for GitHub…")).toBeNull();
  },
};

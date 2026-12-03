import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // The main API client captures fetch and its base URL when it is created:
  // give it an absolute base (Request rejects relative URLs in Node) and route
  // fetch through a swappable stub so tests can answer its requests.
  process.env.VITE_API_URL = "https://console.test";
  const realFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "__apiFetch", {
    value: { impl: realFetch },
    writable: true,
    configurable: true,
  });
  globalThis.fetch = ((...args: Parameters<typeof fetch>) =>
    (
      globalThis as unknown as { __apiFetch: { impl: typeof fetch } }
    ).__apiFetch.impl(...args)) as typeof fetch;
  const loc = {
    origin: "https://console.test",
    href: "https://console.test/",
    pathname: "/",
    search: "",
    hash: "",
    host: "console.test",
    hostname: "console.test",
    protocol: "https:",
  };
  if (typeof globalThis.location === "undefined") {
    Object.defineProperty(globalThis, "location", {
      value: loc,
      configurable: true,
    });
  }
  if (typeof globalThis.window === "undefined") {
    Object.defineProperty(globalThis, "window", {
      value: {
        location: loc,
        document: { cookie: "" },
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      configurable: true,
    });
  }
});

import { ApiError } from "@/api/client";
import {
  autoConnectTarget,
  GithubRow,
  needsGithubLink,
  OrganizationIntegrations,
  SlackRow,
  slackFormKey,
} from "@/pages/settings/organization-integrations";

const visible = {
  id: 4201,
  account: "acme",
  account_type: "Organization" as const,
  manage_url:
    "https://github.com/organizations/acme/settings/installations/4201",
  repository_selection: "selected" as const,
  repository_count: 3,
  repositories: ["acme/trainer", "acme/evals", "acme/data"],
};

const githubRow = (patch: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(GithubRow, {
      recorded: [
        { id: 4201, account: "acme", repository_selection: "selected" },
      ],
      visible: [visible],
      organizationId: "org_1",
      failed: false,
      retrying: false,
      onRetry: () => {},
      onConnect: () => {},
      onDisconnect: () => {},
      ...patch,
    }),
  );

describe("GitHub on Settings → Integrations", () => {
  it("shows connected installations with their repositories, manage link and Disconnect", () => {
    const github = githubRow();
    expect(github).toContain("Connected");
    // Repository access comes from GitHub, not the recorded snapshot.
    expect(github).toContain("3 repositories");
    expect(github).toContain("acme/evals");
    expect(github).toContain(
      'href="https://github.com/organizations/acme/settings/installations/4201"',
    );
    expect(github).toContain("Disconnect");
    expect(github).toContain("Connect another GitHub account");
    // Nothing links out to onboarding.
    expect(github).not.toContain("/onboarding");
  });

  it("installs the app inline when nothing is connected", () => {
    const none = githubRow({ recorded: [] });
    expect(none).toContain("Not connected");
    // An installation only the admin can see isn't shown as the organization's.
    expect(none).not.toContain("Disconnect");
    expect(none).not.toContain("/onboarding");
    // The onboarding installer checks GitHub itself.
    expect(none).toContain("Checking GitHub…");
  });

  it("can't vouch for installations GitHub no longer lists or that have no repositories", () => {
    // Uninstalled or suspended since it was connected.
    const gone = githubRow({
      recorded: [{ id: 9, account: "other", repository_selection: "selected" }],
    });
    expect(gone).toContain("Can&#x27;t verify");
    expect(gone).toContain("not found on your GitHub account");
    expect(gone).not.toContain("Manage on GitHub");
    expect(gone).not.toContain("Connected");
    expect(gone).toContain("Disconnect");

    // Repository access cut to zero is not a working connection.
    const empty = githubRow({
      visible: [{ ...visible, repository_count: 0, repositories: [] }],
    });
    expect(empty).toContain("No repositories");
    expect(empty).toContain("no repositories");
    expect(empty).not.toContain("Connected");
    // "All repositories" with none left is no working connection either.
    const allButNone = githubRow({
      visible: [
        {
          ...visible,
          repository_selection: "all",
          repository_count: 0,
          repositories: [],
        },
      ],
    });
    expect(allButNone).toContain("No repositories");
    expect(allButNone).not.toContain("Connected");
  });

  it("asks to link GitHub when it can't check access", () => {
    const unlinked = githubRow({ visible: [], authorizationRequired: true });
    expect(unlinked).toContain("Can&#x27;t verify");
    expect(unlinked).toContain("Link GitHub account");
    expect(unlinked).not.toContain("not found on your GitHub account");
  });

  it("gives no verdict while GitHub's answer loads", () => {
    const loading = githubRow({ visible: null });
    expect(loading).not.toContain("Connected");
    expect(loading).not.toContain("verify");
    expect(githubRow({ recorded: null })).toContain("Checking GitHub…");
  });

  it("runs one connect or disconnect at a time", () => {
    const disabledDisconnect =
      /<button[^>]*disabled=""[^>]*>Disconnect<\/button>/;
    expect(githubRow()).not.toMatch(disabledDisconnect);
    expect(githubRow({ connecting: 4202 })).toMatch(disabledDisconnect);
  });

  it("shows why a connect failed", () => {
    expect(
      githubRow({ actionError: "Select at least one repository." }),
    ).toContain("Select at least one repository.");
  });
});

describe("connecting after an install", () => {
  const other = { ...visible, id: 4202, account: "acme-labs" };

  it("connects only an installation GitHub confirms after the install started", () => {
    // Already there when the admin opened GitHub: never connected by itself.
    expect(autoConnectTarget(visible, [4201], [])).toBeNull();
    expect(autoConnectTarget(other, [4201], [])).toBe(other);
    // No install started here, already connected, or no repositories.
    expect(autoConnectTarget(other, null, [])).toBeNull();
    expect(autoConnectTarget(other, [4201], [4202])).toBeNull();
    expect(
      autoConnectTarget({ ...other, repository_count: 0 }, [4201], []),
    ).toBeNull();
  });
});

describe("GitHub authorization", () => {
  it("asks to relink when GitHub isn't linked or its token was revoked", () => {
    expect(needsGithubLink({ status: "authorization_required" }, null)).toBe(
      true,
    );
    expect(
      needsGithubLink(undefined, new ApiError(403, { code: "forbidden" })),
    ).toBe(true);
    expect(
      needsGithubLink(undefined, new ApiError(503, { code: "unavailable" })),
    ).toBe(false);
    expect(needsGithubLink({ status: "installed" }, null)).toBe(false);
  });
});

const onboarding = (
  slack: { status: "pending" | "active"; email?: string } | null,
) => ({
  nda: null,
  slack: slack
    ? {
        channel_id: "C1",
        channel_name: "ext-acme-gradiated",
        status: slack.status,
        invited_email: slack.email ?? "alex@acme.com",
        invited_at: "2026-11-26T10:00:00.000Z",
      }
    : null,
  github_installations: [],
  contact_channel: null,
  submitted_at: null,
});

describe("Slack on Settings → Integrations", () => {
  const slack = (state: Parameters<typeof onboarding>[0]) =>
    renderToStaticMarkup(
      createElement(SlackRow, {
        organizationId: "org_1",
        organizationName: "Acme",
        email: "alex@acme.com",
        onboarding: onboarding(state),
        failed: false,
        retrying: false,
        onRetry: () => {},
        onInvited: () => {},
      }),
    );

  it("opens the channel with the first invite", () => {
    const none = slack(null);
    expect(none).toContain("Not connected");
    expect(none).toContain("open");
    expect(none).toContain("#ext-acme-gradiated");
    expect(none).toContain("Send invite");
    expect(none).toContain('value="alex@acme.com"');
  });

  it("sends the invite a pending channel never sent", () => {
    const pending = slack({ status: "pending" });
    expect(pending).toContain("Invite not sent");
    expect(pending).toContain("Send invite");
    expect(pending).not.toContain("Invite sent to");
  });

  it("shows who was invited and offers to resend", () => {
    const active = slack({ status: "active" });
    expect(active).toContain("Invite sent");
    expect(active).toContain("Invite sent to");
    expect(active).toContain("alex@acme.com");
    expect(active).toContain("#ext-acme-gradiated");
    expect(active).toMatch(/Resend (invite|in \d+s)/);
    // Another address needs a new invite.
    expect(slack({ status: "active", email: "sam@acme.com" })).toContain(
      'value="sam@acme.com"',
    );
  });
});

describe("the Slack invite form", () => {
  it("starts over when the loaded invitation changes", () => {
    const pending = (email: string) => onboarding({ status: "pending", email });
    const loading = slackFormKey("org_1", undefined);
    const invited = slackFormKey("org_1", pending("sam@acme.com"));
    expect(invited).not.toBe(loading);
    expect(slackFormKey("org_1", pending("alex@acme.com"))).not.toBe(invited);
    expect(slackFormKey("org_2", pending("sam@acme.com"))).not.toBe(invited);
  });
});

describe("switching organization", () => {
  it("starts the organization's integrations afresh", () => {
    const props = {
      organizationName: "Acme",
      email: "alex@acme.com",
      canManage: true,
    };
    expect(
      OrganizationIntegrations({ ...props, organizationId: "org_1" }).key,
    ).toBe("org_1");
    expect(
      OrganizationIntegrations({ ...props, organizationId: "org_2" }).key,
    ).toBe("org_2");
  });
});

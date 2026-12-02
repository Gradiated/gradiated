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
  GithubRow,
  needsGithubLink,
  SlackRow,
  slackFormKey,
} from "@/pages/settings/organization-integrations";

describe("organization integrations on Settings → Integrations", () => {
  it("shows GitHub installations with their manage links and the Slack channel's status", () => {
    const visible = {
      id: 4201,
      account: "acme",
      account_type: "Organization" as const,
      manage_url:
        "https://github.com/organizations/acme/settings/installations/4201",
      repository_selection: "selected" as const,
      repository_count: 3,
      repositories: [],
    };
    const row = (
      recorded: { id: number; account: string }[],
      submitted = true,
    ) =>
      renderToStaticMarkup(
        createElement(GithubRow, {
          recorded: recorded.map((r) => ({
            ...r,
            repository_selection: "selected" as const,
          })),
          visible: [visible],
          submitted,
          organizationId: "org_1",
          failed: false,
          retrying: false,
          onRetry: () => {},
        }),
      );
    // What onboarding recorded for the organization, with the admin's manage link.
    const github = row([{ id: 4201, account: "acme" }]);
    expect(github).toContain("Connected");
    // Repository access comes from GitHub, not the onboarding snapshot.
    expect(github).toContain("3 repositories");
    expect(github).toContain(
      'href="https://github.com/organizations/acme/settings/installations/4201"',
    );
    // Settings doesn't start installs it can't record for the organization.
    expect(github).not.toContain("Install");
    // An installation only the admin can see isn't shown as the organization's.
    expect(row([])).toContain("Not connected");
    expect(row([])).not.toContain("acme");
    expect(row([], false)).toContain("Set up GitHub");
    expect(row([], false)).toContain(
      'href="/onboarding?journey=post-training&amp;from=%2Fsettings%2Fworkspace%2Fintegrations&amp;organization=org_1"',
    );
    expect(row([{ id: 9, account: "other" }])).not.toContain(
      "Manage on GitHub",
    );
    // Uninstalled or suspended since onboarding: GitHub no longer lists it.
    const gone = row([{ id: 9, account: "other" }]);
    expect(gone).toContain("Can&#x27;t verify");
    expect(gone).toContain("not found on your GitHub account");
    expect(gone).not.toContain("Connected");
    const render = (patch: Record<string, unknown>) =>
      renderToStaticMarkup(
        createElement(GithubRow, {
          recorded: [
            { id: 4201, account: "acme", repository_selection: "selected" },
          ],
          visible: [visible],
          submitted: true,
          organizationId: "org_1",
          failed: false,
          retrying: false,
          onRetry: () => {},
          ...patch,
        }),
      );
    // No linked GitHub account: nothing can be checked, so offer to link one.
    const unlinked = render({ visible: [], authorizationRequired: true });
    expect(unlinked).toContain("Can&#x27;t verify");
    expect(unlinked).toContain("Link GitHub account");
    expect(unlinked).not.toContain("not found on your GitHub account");
    // Repository access cut to zero is not a working connection.
    const empty = render({
      visible: [{ ...visible, repository_count: 0 }],
    });
    expect(empty).toContain("No repositories");
    expect(empty).toContain("no repositories");
    // "All repositories" with none left is no working connection either.
    const allButNone = render({
      visible: [
        { ...visible, repository_selection: "all", repository_count: 0 },
      ],
    });
    expect(allButNone).toContain("No repositories");
    expect(allButNone).not.toContain("Connected");
    expect(empty).not.toContain("Connected");

    // While GitHub's answer loads, no verdict.
    const loading = renderToStaticMarkup(
      createElement(GithubRow, {
        recorded: [
          { id: 4201, account: "acme", repository_selection: "selected" },
        ],
        visible: null,
        submitted: true,
        organizationId: "org_1",
        failed: false,
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(loading).not.toContain("Connected");
    expect(loading).not.toContain("verify");

    const slack = (status: "pending" | "active" | null) =>
      renderToStaticMarkup(
        createElement(SlackRow, {
          organizationId: "org_1",
          organizationName: "Acme",
          email: "alex@acme.com",
          onboarding: {
            nda: null,
            slack: status
              ? {
                  channel_id: "C1",
                  channel_name: "ext-acme-gradiated",
                  status,
                  invited_email: "alex@acme.com",
                  invited_at: "2026-11-26T10:00:00.000Z",
                }
              : null,
            github_installations: [],
            contact_channel: null,
            submitted_at: null,
          },
          failed: false,
          retrying: false,
          onRetry: () => {},
          onInvited: () => {},
        }),
      );
    expect(slack(null)).toContain("Not connected");
    expect(slack(null)).toContain("Invite to Slack");
    // Pending: the channel exists but no invitation went out.
    expect(slack("pending")).toContain("Invite not sent");
    expect(slack("pending")).toContain("Send invite");
    expect(slack("pending")).not.toContain("invitation sent to");
    // Slack accepted the invitation request; the customer may not have yet.
    expect(slack("active")).toContain("Invite sent");
    expect(slack("active")).toContain("#ext-acme-gradiated");
    expect(slack("active")).toContain("Resend invite");
  });
});

describe("the Slack invite form", () => {
  it("starts over when the loaded invitation changes", () => {
    const onboarding = (email: string | null) => ({
      nda: null,
      slack: email
        ? {
            channel_id: "C1",
            channel_name: "ext-acme-gradiated",
            status: "pending" as const,
            invited_email: email,
            invited_at: "2026-11-26T10:00:00.000Z",
          }
        : null,
      github_installations: [],
      contact_channel: null,
      submitted_at: null,
    });
    const loading = slackFormKey("org_1", undefined);
    const invited = slackFormKey("org_1", onboarding("sam@acme.com"));
    expect(invited).not.toBe(loading);
    expect(slackFormKey("org_1", onboarding("alex@acme.com"))).not.toBe(
      invited,
    );
    expect(slackFormKey("org_2", onboarding("sam@acme.com"))).not.toBe(invited);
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

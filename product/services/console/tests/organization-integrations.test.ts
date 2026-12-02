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

import {
  awaitingGithubInstall,
  GithubRow,
  SlackRow,
  slackFormKey,
} from "@/pages/settings/organization-integrations";

describe("organization integrations on Settings → Integrations", () => {
  it("shows GitHub installations with their manage links and the Slack channel's status", () => {
    const github = renderToStaticMarkup(
      createElement(GithubRow, {
        installations: [
          {
            id: 4201,
            account: "acme",
            account_type: "Organization",
            manage_url:
              "https://github.com/organizations/acme/settings/installations/4201",
            repository_selection: "selected",
            repository_count: 3,
            repositories: [],
          },
        ],
        failed: false,
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(github).toContain("Connected");
    expect(github).toContain("3 repositories");
    expect(github).toContain(
      'href="https://github.com/organizations/acme/settings/installations/4201"',
    );
    expect(github).toContain("Install on another account");

    const none = renderToStaticMarkup(
      createElement(GithubRow, {
        installations: [],
        failed: false,
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(none).toContain("Not installed");
    expect(none).toContain("Install GitHub app");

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
    expect(slack("pending")).toContain("Invited");
    expect(slack("pending")).toContain("Resend invite");
    expect(slack("active")).toContain("Connected");
    expect(slack("active")).toContain("#ext-acme-gradiated");
    expect(slack("active")).not.toContain("Resend invite");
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

describe("after opening GitHub's install page", () => {
  it("keeps checking until a new installation shows up", () => {
    const installation = {
      id: 4201,
      account: "acme",
      account_type: "Organization" as const,
      manage_url:
        "https://github.com/organizations/acme/settings/installations/4201",
      repository_selection: "selected" as const,
      repository_count: 3,
      repositories: [],
    };
    expect(awaitingGithubInstall(null, [])).toBe(false);
    expect(awaitingGithubInstall(0, [])).toBe(true);
    expect(awaitingGithubInstall(0, null)).toBe(true);
    expect(awaitingGithubInstall(0, [installation])).toBe(false);
    expect(awaitingGithubInstall(1, [installation])).toBe(true);
  });
});

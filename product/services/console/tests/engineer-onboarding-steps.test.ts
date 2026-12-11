import { describe, expect, it } from "vitest";
import {
  githubInstallUrl,
  githubLinkProblem,
  proposedSlackChannel,
  slackInvitationProblem,
  submitProblem,
} from "@/lib/engineer-onboarding";

describe("integration error messages", () => {
  it.each([
    "nda_required",
    "github_authorization_required",
    "github_installation_unverified",
    "github_repositories_required",
    "slack_channel_required",
  ])("maps %s to a user-facing message", (code) => {
    expect(submitProblem(code)?.message).toBeTruthy();
  });

  it("leaves unknown errors to their own message", () => {
    expect(submitProblem(undefined)).toBeUndefined();
    expect(submitProblem("conflict")).toBeUndefined();
  });

  it("maps Slack invitation conflicts by code", () => {
    expect(slackInvitationProblem("slack_channel_name_taken")).toMatchObject({
      renameChannel: true,
    });
    expect(
      slackInvitationProblem("slack_invitation_cooldown")?.message,
    ).toMatch(/30 seconds/);
    expect(slackInvitationProblem("nda_required")).toBeUndefined();
  });
});

describe("Slack channel naming", () => {
  it("proposes a channel name Slack accepts from the company name", () => {
    expect(proposedSlackChannel("Acme, Inc.")).toBe("ext-acme-inc-gradiated");
    expect(proposedSlackChannel("Café Société")).toBe(
      "ext-cafe-societe-gradiated",
    );
    expect(proposedSlackChannel("!!!")).toBe("ext-customer-gradiated");
    expect(proposedSlackChannel("a".repeat(200)).length).toBeLessThanOrEqual(
      80,
    );
  });
});

describe("GitHub installation link", () => {
  it("carries the linking state onto the app installation", () => {
    expect(
      githubInstallUrl(
        "https://github.com/login/oauth/authorize?client_id=x&state=abc&code_challenge=y",
      ),
    ).toBe("https://github.com/apps/gradiated/installations/new?state=abc");
  });

  it("rejects an authorization URL that is not GitHub's or has no state", () => {
    expect(() =>
      githubInstallUrl("https://evil.example/login/oauth/authorize?state=abc"),
    ).toThrow();
    expect(() =>
      githubInstallUrl("https://github.com/login/oauth/authorize"),
    ).toThrow();
  });
});

describe("GitHub link problems", () => {
  it("explains a GitHub account that belongs to another user", () => {
    expect(
      githubLinkProblem("account_already_linked_to_different_user"),
    ).toMatch(/already connected to a different Gradiated account/);
    expect(githubLinkProblem("access_denied")).toMatch(
      /Install GitHub app again/,
    );
  });
});

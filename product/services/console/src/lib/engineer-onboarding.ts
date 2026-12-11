import { z } from "zod";

import {
  invitationPath,
  isOAuthNext,
  nextPath,
  type LoginSearch,
} from "@/lib/login-search";

export interface OnboardingSearch {
  organization?: string;
  next?: string;
  /** Back from the quickstart to an organization already set up. */
  step?: "organization";
}

export const engineerOnboardingKey = (organizationId: string) => [
  "engineer-onboarding",
  organizationId,
];

export const parseOnboardingSearch = (
  search: Record<string, unknown>,
): OnboardingSearch => {
  const organization = z.uuid().safeParse(search.organization);
  const next = nextPath(search.next);

  return {
    ...(next ? { next } : {}),
    ...(organization.success ? { organization: organization.data } : {}),
    ...(search.step === "organization"
      ? { step: "organization" as const }
      : {}),
  };
};

const DEFAULT_LANDING = new Set(["/", "/api-keys"]);

export const loginSearchFor = (location: {
  pathname: string;
  search: Record<string, unknown>;
  href: string;
}): LoginSearch => {
  if (location.pathname === "/onboarding") {
    const preserved = nextPath(location.search.next);
    return preserved ? { next: preserved } : {};
  }
  const next = nextPath(location.href);
  // Sign-in already lands on the API keys page.
  return next && !DEFAULT_LANDING.has(next) ? { next } : {};
};

export const signInCallbacks = (search: LoginSearch, consoleOrigin: string) => {
  // An invitation, then an OAuth authorization, comes before onboarding.
  const required = search.invitation
    ? invitationPath(search.invitation)
    : isOAuthNext(search)
      ? search.next
      : undefined;
  const returnTo = required ? undefined : search.next;
  const newUserOnboardingPath = returnTo
    ? `/onboarding?${new URLSearchParams({ next: returnTo }).toString()}`
    : "/onboarding";
  const callbackUrl = (path: string) => new URL(path, consoleOrigin).toString();
  const retry = new URLSearchParams({
    ...(search.next && !search.invitation ? { next: search.next } : {}),
  }).toString();

  return {
    callbackURL: callbackUrl(required ?? returnTo ?? "/api-keys"),
    newUserCallbackURL: callbackUrl(
      !search.invitation && required
        ? `/onboarding?${new URLSearchParams({ next: required }).toString()}`
        : (required ?? newUserOnboardingPath),
    ),
    errorCallbackURL: callbackUrl(retry ? `/login?${retry}` : "/login"),
  };
};

export const repositoryCount = (count: number) =>
  `${count} ${count === 1 ? "repository" : "repositories"}`;

const submitProblems: Record<string, { message: string }> = {
  nda_required: {
    message: "Your mutual NDA is not complete. Review and sign it again.",
  },
  github_authorization_required: {
    message: "Install the GitHub app again so we can verify it.",
  },
  github_installation_unverified: {
    message:
      "GitHub did not confirm the selected installation. Check its repository access and try again.",
  },
  github_repositories_required: {
    message: "Select at least one repository for the Gradiated app on GitHub.",
  },
  slack_channel_required: {
    message: "Send the Slack invitation, or choose email instead.",
  },
};

export const submitProblem = (code: string | undefined) =>
  code ? submitProblems[code] : undefined;

export const slackInvitationProblem = (code: string | undefined) => {
  if (code === "slack_channel_name_taken")
    return {
      message: "That channel name is already in use.",
      renameChannel: true,
    };

  if (code === "slack_invitation_cooldown")
    return {
      message:
        "We just sent a Slack invitation. You can send another in 30 seconds.",
      renameChannel: false,
    };

  return undefined;
};

export const SLACK_CHANNEL_PATTERN = /^ext-[a-z0-9]+(?:-[a-z0-9]+)*-gradiated$/;

export const proposedSlackChannel = (company: string) => {
  const slug =
    company
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 66)
      .replace(/-$/g, "") || "customer";

  return `ext-${slug}-gradiated`;
};

/* Development uses the Gradiated [DEV] app, whose callback is localhost. */
export const GITHUB_APP_INSTALL_URL = `https://github.com/apps/${import.meta.env.VITE_GITHUB_APP_SLUG || "gradiated"}/installations/new`;

export const GITHUB_RETURN_PATH = "/onboarding/github-connected";

/* Linking a GitHub account that already belongs to another Gradiated user is
   refused; anything else is worth one more try. */
export const githubLinkProblem = (error: string) =>
  error === "account_already_linked_to_different_user"
    ? "That GitHub account is already connected to a different Gradiated account. Sign in to that account to continue, or use a different GitHub account."
    : "Close this tab and choose Install GitHub app again on the setup page.";

/* One trip to GitHub: the app requests user authorization during
   installation, so GitHub returns to Better Auth's GitHub callback with an
   OAuth code. Reusing the state Better Auth issued for linkSocial lets that
   callback link the user's GitHub account, which the API then uses to verify
   the installation. */
export const githubInstallUrl = (authorizationUrl: string) => {
  const url = new URL(authorizationUrl);
  const state = url.searchParams.get("state");
  if (url.protocol !== "https:" || url.hostname !== "github.com" || !state)
    throw new Error("Unexpected GitHub authorization URL.");

  const install = new URL(GITHUB_APP_INSTALL_URL);
  install.searchParams.set("state", state);

  return install.toString();
};

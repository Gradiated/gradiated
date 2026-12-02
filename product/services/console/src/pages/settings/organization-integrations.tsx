import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Hash, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { ApiError } from "@/api/client";
import {
  createSlackInvitation,
  getEngineerOnboarding,
  getGithubInstallations,
  type EngineerOnboarding,
  type GithubInstallation,
} from "@/api/engineer-onboarding";
import { authClient } from "@/auth";
import { GitHubIcon } from "@/components/icons";
import { StatusBadge } from "@/components/training/status-badge";
import { INTEGRATION_STATUS } from "@/components/training/integrations";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { httpStatus } from "@/lib/errors";
import {
  engineerOnboardingKey,
  proposedSlackChannel,
  repositoryCount,
  SLACK_CHANNEL_PATTERN,
  slackInvitationProblem,
} from "@/lib/engineer-onboarding";
import { POST_TRAINING_JOURNEY } from "@/lib/login-search";
import { LoadFailed } from "@/pages/console-page";

// A revoked GitHub token answers 403: relinking, not retrying, fixes it.
export const needsGithubLink = (
  data: { status: string } | undefined,
  error: unknown,
) => data?.status === "authorization_required" || httpStatus(error) === 403;

export const OrganizationIntegrations = ({
  organizationId,
  organizationName,
  email,
  canManage,
}: {
  organizationId: string;
  organizationName: string;
  email: string;
  canManage: boolean;
}) => {
  const github = useQuery({
    queryKey: ["github-installations", organizationId],
    queryFn: () => getGithubInstallations(organizationId),
    enabled: canManage,
    retry: false,
  });
  const onboarding = useQuery({
    queryKey: engineerOnboardingKey(organizationId),
    queryFn: () => getEngineerOnboarding(organizationId),
    enabled: canManage,
    retry: false,
  });

  const githubNeedsLink = needsGithubLink(
    github.data,
    github.isError ? github.error : null,
  );

  return (
    <section aria-labelledby="organization-integrations" className="space-y-3">
      <div>
        <h2 id="organization-integrations" className="text-sm font-semibold">
          Organization
        </h2>
        <p className="text-xs text-muted-foreground">
          Shared by every workspace in {organizationName}.
        </p>
      </div>
      {canManage ? (
        <div className="divide-y rounded-xl border bg-card">
          <GithubRow
            recorded={onboarding.data?.github_installations ?? null}
            visible={github.data?.installations ?? null}
            authorizationRequired={githubNeedsLink}
            submitted={Boolean(onboarding.data?.submitted_at)}
            organizationId={organizationId}
            failed={onboarding.isError || (github.isError && !githubNeedsLink)}
            retrying={onboarding.isFetching || github.isFetching}
            onRetry={() => {
              void onboarding.refetch();
              void github.refetch();
            }}
          />
          <SlackRow
            // Its form starts from the loaded invitation; remount when it changes.
            key={slackFormKey(organizationId, onboarding.data)}
            organizationId={organizationId}
            organizationName={organizationName}
            email={email}
            onboarding={onboarding.data ?? null}
            failed={onboarding.isError}
            retrying={onboarding.isFetching}
            onRetry={() => void onboarding.refetch()}
            onInvited={() => void onboarding.refetch()}
          />
        </div>
      ) : (
        <p className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
          Organization admins manage the GitHub app and the Slack channel.
        </p>
      )}
    </section>
  );
};

const Row = ({
  icon,
  name,
  status,
  children,
  action,
}: {
  icon: React.ReactNode;
  name: string;
  status: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) => (
  <div className="flex flex-wrap items-start gap-3 px-4 py-3">
    <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/40">
      {icon}
    </span>
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{name}</p>
        {status}
      </div>
      {children}
    </div>
    {action ? <div className="shrink-0">{action}</div> : null}
  </div>
);

export interface RecordedGithubInstallation {
  id: number;
  account: string;
  repository_selection: "all" | "selected";
}

export const githubSetupHref = (organizationId: string) =>
  `/onboarding?${new URLSearchParams({
    journey: POST_TRAINING_JOURNEY,
    from: "/settings/workspace/integrations",
    organization: organizationId,
  })}`;

// Lists what onboarding recorded for the organization; manage links come from
// the admin's own GitHub view, which only has the installations they can see.
export const GithubRow = ({
  recorded,
  visible,
  authorizationRequired = false,
  submitted,
  organizationId,
  failed,
  retrying,
  onRetry,
}: {
  recorded: readonly RecordedGithubInstallation[] | null;
  visible: readonly GithubInstallation[] | null;
  authorizationRequired?: boolean;
  submitted: boolean;
  organizationId: string;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
}) => {
  const [linkError, setLinkError] = useState("");
  const live = new Map((visible ?? []).map((item) => [item.id, item]));
  const connected = (recorded?.length ?? 0) > 0;
  const found = (recorded ?? []).flatMap((item) => live.get(item.id) ?? []);
  const usableCount = found.filter(hasRepositoryAccess).length;

  const linkGithub = async () => {
    setLinkError("");
    const result = await authClient.linkSocial({
      provider: "github",
      callbackURL: window.location.href,
    });
    if (result.error)
      setLinkError(
        result.error.message ?? "Could not link your GitHub account.",
      );
  };

  return (
    <Row
      icon={<GitHubIcon className="size-4" />}
      name="GitHub"
      status={
        recorded && !connected ? (
          <StatusBadge label="Not connected" tone="neutral" />
        ) : connected && visible ? (
          <StatusBadge
            {...(authorizationRequired
              ? { label: "Can't verify", tone: "warning" as const }
              : usableCount
                ? INTEGRATION_STATUS.active
                : found.length
                  ? { label: "No repositories", tone: "warning" as const }
                  : { label: "Can't verify", tone: "warning" as const })}
          />
        ) : null
      }
      action={
        connected && authorizationRequired ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void linkGithub()}
          >
            Link GitHub account
          </Button>
        ) : recorded && !connected && !submitted ? (
          <Button asChild variant="outline" size="sm">
            <a href={githubSetupHref(organizationId)}>Set up GitHub</a>
          </Button>
        ) : null
      }
    >
      {failed ? (
        <LoadFailed
          subject="GitHub installations"
          retrying={retrying}
          onRetry={onRetry}
        />
      ) : recorded === null ? (
        <p className="text-xs text-muted-foreground">Checking GitHub…</p>
      ) : connected ? (
        <ul className="space-y-1">
          {recorded.map((item) => {
            // The record is a snapshot from onboarding; GitHub has the current access.
            const current = live.get(item.id);

            return (
              <li key={item.id} className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {item.account}
                </span>{" "}
                ·{" "}
                {current?.repository_count === 0
                  ? "no repositories"
                  : (current?.repository_selection ??
                        item.repository_selection) === "all"
                    ? "all repositories"
                    : current
                      ? repositoryCount(current.repository_count)
                      : "selected repositories"}
                {visible && !current && !authorizationRequired ? (
                  <>
                    {" "}
                    · not found on your GitHub account (uninstalled, suspended
                    or not shared with you)
                  </>
                ) : null}
                {current ? (
                  <>
                    {" "}
                    ·{" "}
                    <a
                      href={current.manage_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
                    >
                      Manage on GitHub
                      <ExternalLink className="size-3" />
                    </a>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          {submitted
            ? "No GitHub app installation is recorded for this organization."
            : "Install the Gradiated GitHub app while setting up your post-training project."}
        </p>
      )}
      {connected && authorizationRequired ? (
        <p className="text-xs text-muted-foreground">
          Link your GitHub account to check the current access.
        </p>
      ) : null}
      {linkError ? (
        <p className="text-xs text-destructive">{linkError}</p>
      ) : null}
    </Row>
  );
};

const hasRepositoryAccess = (installation: GithubInstallation) =>
  installation.repository_count > 0;

export const slackFormKey = (
  organizationId: string,
  onboarding: EngineerOnboarding | undefined,
) =>
  [
    organizationId,
    onboarding ? "loaded" : "loading",
    onboarding?.slack?.invited_email ?? "",
    onboarding?.slack?.channel_name ?? "",
  ].join(":");

export const SlackRow = ({
  organizationId,
  organizationName,
  email,
  onboarding,
  failed,
  retrying,
  onRetry,
  onInvited,
}: {
  organizationId: string;
  organizationName: string;
  email: string;
  onboarding: EngineerOnboarding | null;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  onInvited: () => void;
}) => {
  const slack = onboarding?.slack ?? null;
  const [inviting, setInviting] = useState(false);
  const [recipient, setRecipient] = useState(slack?.invited_email ?? email);
  const [channel, setChannel] = useState(
    slack?.channel_name ?? proposedSlackChannel(organizationName),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const validRecipient = z.email().safeParse(recipient.trim()).success;
  const validChannel =
    SLACK_CHANNEL_PATTERN.test(channel) && channel.length <= 80;

  const send = async () => {
    if (busy || !validRecipient || !validChannel) return;
    setBusy(true);
    setError("");
    try {
      await createSlackInvitation(organizationId, {
        email: recipient.trim().toLowerCase(),
        // The channel name is chosen once, with the first invitation.
        channelName: slack ? undefined : channel,
      });
      setInviting(false);
      onInvited();
    } catch (cause) {
      setError(
        slackInvitationProblem(
          cause instanceof ApiError ? cause.code : undefined,
        )?.message ??
          (cause instanceof Error
            ? cause.message
            : "Could not send the Slack invitation."),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Row
      icon={<Hash className="size-4" strokeWidth={1.8} />}
      name="Slack"
      status={
        onboarding ? (
          <StatusBadge
            {...(slack
              ? INTEGRATION_STATUS[slack.status]
              : { label: "Not connected", tone: "neutral" as const })}
            {...(slack
              ? {
                  label:
                    slack.status === "pending"
                      ? "Invite not sent"
                      : "Invite sent",
                }
              : {})}
          />
        ) : null
      }
      action={
        onboarding && !inviting ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setInviting(true)}
          >
            {slack?.status === "active"
              ? "Resend invite"
              : slack
                ? "Send invite"
                : "Invite to Slack"}
          </Button>
        ) : null
      }
    >
      {failed ? (
        <LoadFailed
          subject="the Slack channel"
          retrying={retrying}
          onRetry={onRetry}
        />
      ) : onboarding === null ? (
        <p className="text-xs text-muted-foreground">Checking Slack…</p>
      ) : slack ? (
        <p className="text-xs text-muted-foreground">
          Slack Connect channel{" "}
          <span className="font-medium text-foreground">
            #{slack.channel_name}
          </span>
          {slack.status === "active" && slack.invited_email
            ? `, invitation sent to ${slack.invited_email}`
            : ""}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          A shared Slack Connect channel with your Gradiated researcher.
        </p>
      )}
      {inviting ? (
        <div className="flex flex-wrap items-end gap-2 pt-2">
          {slack ? null : (
            <Field className="min-w-56 flex-1">
              <FieldLabel htmlFor="settings-slack-channel">
                Channel name
              </FieldLabel>
              <Input
                id="settings-slack-channel"
                maxLength={80}
                value={channel}
                aria-invalid={!validChannel}
                onChange={(event) => {
                  setChannel(event.target.value);
                  setError("");
                }}
              />
            </Field>
          )}
          <Field className="min-w-56 flex-1">
            <FieldLabel htmlFor="settings-slack-email">Invite email</FieldLabel>
            <Input
              id="settings-slack-email"
              type="email"
              maxLength={200}
              value={recipient}
              aria-invalid={!validRecipient}
              onChange={(event) => {
                setRecipient(event.target.value);
                setError("");
              }}
            />
          </Field>
          <Button
            type="button"
            size="sm"
            disabled={busy || !validRecipient || !validChannel}
            onClick={() => void send()}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : null}
            Send invite
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setInviting(false)}
          >
            Cancel
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </Row>
  );
};

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Hash, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { ApiError } from "@/api/client";
import {
  createSlackInvitation,
  getEngineerOnboarding,
  getGithubInstallations,
  type EngineerOnboarding,
  type GithubInstallation,
} from "@/api/engineer-onboarding";
import { GitHubIcon } from "@/components/icons";
import { StatusBadge } from "@/components/training/status-badge";
import { INTEGRATION_STATUS } from "@/components/training/integrations";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  engineerOnboardingKey,
  proposedSlackChannel,
  repositoryCount,
  SLACK_CHANNEL_PATTERN,
  slackInvitationProblem,
} from "@/lib/engineer-onboarding";
import { startGithubInstall } from "@/lib/github-install";
import { LoadFailed } from "@/pages/console-page";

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
            installations={github.data?.installations ?? null}
            failed={github.isError}
            retrying={github.isFetching}
            onRetry={() => void github.refetch()}
            onRefresh={() => void github.refetch()}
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

const INSTALL_POLL_MS = 5_000;

export const awaitingGithubInstall = (
  installedBefore: number | null,
  installations: readonly GithubInstallation[] | null,
) =>
  installedBefore !== null && (installations?.length ?? 0) <= installedBefore;

// Focus refetching is off app-wide, so after opening GitHub's install page
// check on focus and every few seconds until the new installation shows up.
export const useGithubInstallWatch = (
  waiting: boolean,
  refresh: () => void,
) => {
  const latest = useRef(refresh);
  latest.current = refresh;

  useEffect(() => {
    if (!waiting) return;

    const check = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, INSTALL_POLL_MS);

    return () => {
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, [waiting]);
};

export const GithubRow = ({
  installations,
  failed,
  retrying,
  onRetry,
  onRefresh = onRetry,
}: {
  installations: readonly GithubInstallation[] | null;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  onRefresh?: () => void;
}) => {
  const [installedBefore, setInstalledBefore] = useState<number | null>(null);
  const waiting = awaitingGithubInstall(installedBefore, installations);
  useGithubInstallWatch(waiting, onRefresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [installUrl, setInstallUrl] = useState("");

  const install = async () => {
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    setBusy(true);
    setError("");
    setInstallUrl("");
    try {
      const url = await startGithubInstall();
      setInstalledBefore(installations?.length ?? 0);
      if (popup) popup.location.href = url;
      else setInstallUrl(url);
    } catch (cause) {
      popup?.close();
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not start the GitHub installation.",
      );
    } finally {
      setBusy(false);
    }
  };

  const installed = (installations?.length ?? 0) > 0;

  return (
    <Row
      icon={<GitHubIcon className="size-4" />}
      name="GitHub"
      status={
        installations ? (
          <StatusBadge
            {...(installed
              ? INTEGRATION_STATUS.active
              : { label: "Not installed", tone: "neutral" as const })}
          />
        ) : null
      }
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void install()}
        >
          {busy ? <LoaderCircle className="animate-spin" /> : null}
          {installed ? "Install on another account" : "Install GitHub app"}
          <ExternalLink />
        </Button>
      }
    >
      {failed ? (
        <LoadFailed
          subject="GitHub installations"
          retrying={retrying}
          onRetry={onRetry}
        />
      ) : installations === null ? (
        <p className="text-xs text-muted-foreground">Checking GitHub…</p>
      ) : installed ? (
        <ul className="space-y-1">
          {installations.map((item) => (
            <li key={item.id} className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {item.account}
              </span>{" "}
              ·{" "}
              {item.repository_selection === "all"
                ? "all repositories"
                : repositoryCount(item.repository_count)}{" "}
              ·{" "}
              <a
                href={item.manage_url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                Manage on GitHub
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          Install the Gradiated GitHub app on the repositories your researcher
          should work in.
        </p>
      )}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {installUrl ? (
        <a
          className="text-xs font-medium underline underline-offset-4"
          href={installUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Continue to GitHub
        </a>
      ) : null}
    </Row>
  );
};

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
            {...(slack?.status === "pending" ? { label: "Invited" } : {})}
          />
        ) : null
      }
      action={
        onboarding && slack?.status !== "active" && !inviting ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setInviting(true)}
          >
            {slack ? "Resend invite" : "Invite to Slack"}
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
          {slack.status === "pending" && slack.invited_email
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

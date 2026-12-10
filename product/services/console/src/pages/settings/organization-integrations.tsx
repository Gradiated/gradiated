import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  Hash,
  LoaderCircle,
  Plus,
} from "@/components/pixel-icons";
import { useEffect, useState } from "react";

import { ApiError } from "@/api/client";
import {
  connectGithubInstallation,
  disconnectGithubInstallation,
  getEngineerOnboarding,
  getGithubInstallations,
  type EngineerOnboarding,
  type GithubInstallation,
} from "@/api/engineer-onboarding";
import { authClient } from "@/auth";
import { GitHubIcon } from "@/components/icons";
import {
  AccountAvatar,
  GithubAppInstallation,
  InstallationCard,
} from "@/components/integrations/github-app";
import { SlackConnectInvite } from "@/components/integrations/slack-connect";
import { INTEGRATION_STATUS } from "@/components/training/integrations";
import { StatusBadge } from "@/components/training/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { errorMessage, httpStatus } from "@/lib/errors";
import {
  engineerOnboardingKey,
  submitProblem,
} from "@/lib/engineer-onboarding";
import { LoadFailed } from "@/pages/console-page";

// A revoked GitHub token answers 403: relinking, not retrying, fixes it.
export const needsGithubLink = (
  data: { status: string } | undefined,
  error: unknown,
) => data?.status === "authorization_required" || httpStatus(error) === 403;

const githubInstallationsKey = (organizationId: string) => [
  "github-installations",
  organizationId,
];

interface OrganizationIntegrationsProps {
  organizationId: string;
  organizationName: string;
  email: string;
  canManage: boolean;
}

// Nothing started for one organization (an install, a selection) carries over.
export const OrganizationIntegrations = (
  props: OrganizationIntegrationsProps,
) => <OrganizationIntegrationsBody key={props.organizationId} {...props} />;

const OrganizationIntegrationsBody = ({
  organizationId,
  organizationName,
  email,
  canManage,
}: OrganizationIntegrationsProps) => {
  const queryClient = useQueryClient();
  const github = useQuery({
    queryKey: githubInstallationsKey(organizationId),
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
  const settled = (data: EngineerOnboarding) => {
    queryClient.setQueryData(engineerOnboardingKey(organizationId), data);
    void queryClient.invalidateQueries({
      queryKey: githubInstallationsKey(organizationId),
    });
  };
  const connect = useMutation({
    mutationFn: (installationId: number) =>
      connectGithubInstallation(organizationId, installationId),
    onSuccess: settled,
  });
  const disconnect = useMutation({
    mutationFn: (installationId: number) =>
      disconnectGithubInstallation(organizationId, installationId),
    onSuccess: settled,
  });
  const failure = connect.error ?? disconnect.error;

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
            visible={
              github.data?.installations ?? (githubNeedsLink ? [] : null)
            }
            authorizationRequired={githubNeedsLink}
            organizationId={organizationId}
            failed={onboarding.isError || (github.isError && !githubNeedsLink)}
            retrying={onboarding.isFetching || github.isFetching}
            onRetry={() => {
              void onboarding.refetch();
              void github.refetch();
            }}
            connecting={connect.isPending ? connect.variables : null}
            disconnecting={disconnect.isPending ? disconnect.variables : null}
            actionError={failure ? githubActionMessage(failure) : ""}
            onConnect={(installation) => {
              disconnect.reset();
              connect.mutate(installation.id);
            }}
            onDisconnect={(installationId, done) => {
              connect.reset();
              disconnect.mutate(installationId, { onSuccess: done });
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
            onInvited={() => onboarding.refetch()}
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

const githubActionMessage = (error: unknown) =>
  submitProblem(error instanceof ApiError ? error.code : undefined)?.message ??
  errorMessage(error, "Could not update the GitHub connection. Try again.");

const Row = ({
  icon,
  name,
  status,
  description,
  children,
  action,
}: {
  icon: React.ReactNode;
  name: string;
  status: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) => (
  <div className="space-y-3 px-4 py-4">
    <div className="flex flex-wrap items-start gap-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/40">
        {icon}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">{name}</p>
          {status}
        </div>
        {description ? (
          <p className="text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
    {children ? <div className="space-y-3 sm:pl-11">{children}</div> : null}
  </div>
);

export interface RecordedGithubInstallation {
  id: number;
  account: string;
  repository_selection: "all" | "selected";
}

const hasRepositoryAccess = (installation: GithubInstallation) =>
  installation.repository_count > 0;

export const autoConnectTarget = (
  selected: GithubInstallation | null,
  installingFrom: readonly number[] | null,
  connectedIds: readonly number[],
) =>
  selected &&
  installingFrom &&
  !installingFrom.includes(selected.id) &&
  !connectedIds.includes(selected.id) &&
  hasRepositoryAccess(selected)
    ? selected
    : null;

export const GithubRow = ({
  recorded,
  visible,
  authorizationRequired = false,
  organizationId,
  failed,
  retrying,
  onRetry,
  connecting = null,
  disconnecting = null,
  actionError = "",
  onConnect,
  onDisconnect,
}: {
  recorded: readonly RecordedGithubInstallation[] | null;
  visible: readonly GithubInstallation[] | null;
  authorizationRequired?: boolean;
  organizationId: string;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  connecting?: number | null;
  disconnecting?: number | null;
  actionError?: string;
  onConnect: (installation: GithubInstallation) => void;
  onDisconnect: (installationId: number, done: () => void) => void;
}) => {
  const [linkError, setLinkError] = useState("");
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<GithubInstallation | null>(null);
  // The installations already there when the admin opened GitHub from here:
  // only one GitHub confirms after that connects by itself.
  const [installingFrom, setInstallingFrom] = useState<number[] | null>(null);
  const [confirming, setConfirming] =
    useState<RecordedGithubInstallation | null>(null);
  const live = new Map((visible ?? []).map((item) => [item.id, item]));
  const connectedIds = (recorded ?? []).map((item) => item.id);
  const connectedKey = connectedIds.join(",");
  // Each response is a whole onboarding snapshot: one action at a time, so
  // an older snapshot never lands last.
  const pending = connecting !== null || disconnecting !== null;
  const connected = connectedIds.length > 0;
  const found = (recorded ?? []).flatMap((item) => live.get(item.id) ?? []);
  const usableCount = found.filter(hasRepositoryAccess).length;
  const installer = recorded !== null && !failed && (!connected || adding);
  const ready =
    selected !== null &&
    hasRepositoryAccess(selected) &&
    !connectedIds.includes(selected.id);

  useEffect(() => {
    const target = autoConnectTarget(selected, installingFrom, connectedIds);
    if (!target || pending) return;

    setInstallingFrom(null);
    onConnect(target);
  }, [selected, installingFrom, connectedIds, pending, onConnect]);

  useEffect(() => {
    if (selected && connectedKey.split(",").includes(String(selected.id))) {
      setSelected(null);
      setAdding(false);
    }
  }, [selected, connectedKey]);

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
      description="The Gradiated GitHub app gives your researcher the repositories you choose."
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
        <div className="space-y-2">
          {recorded.map((item) => {
            // The record is a snapshot from when it was connected; GitHub has
            // the current access.
            const current = live.get(item.id);
            const disconnectButton = (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setConfirming(item)}
              >
                {disconnecting === item.id ? (
                  <LoaderCircle className="animate-spin" />
                ) : null}
                Disconnect
              </Button>
            );

            return current ? (
              <InstallationCard
                key={item.id}
                installation={current}
                action={disconnectButton}
              />
            ) : (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border p-4"
              >
                <AccountAvatar account={item.account} />
                <span className="flex min-w-48 flex-1 flex-col gap-0.5 text-sm">
                  <span className="font-medium">{item.account}</span>
                  <span className="text-muted-foreground">
                    {item.repository_selection === "all"
                      ? "all repositories"
                      : "selected repositories"}
                    {visible && !authorizationRequired
                      ? " · not found on your GitHub account (uninstalled, suspended or not shared with you)"
                      : ""}
                  </span>
                </span>
                {disconnectButton}
              </div>
            );
          })}
          {authorizationRequired ? (
            <p className="text-xs text-muted-foreground">
              Link your GitHub account to check the current access.
            </p>
          ) : null}
        </div>
      ) : null}
      {installer ? (
        <div className="space-y-3">
          <GithubAppInstallation
            organizationId={organizationId}
            selectedId={selected?.id ?? null}
            hiddenIds={connectedIds}
            onChange={(next) => setSelected(next)}
            onInstallStarted={(seenIds) => {
              setSelected(null);
              setInstallingFrom(seenIds);
            }}
          />
          <div className="flex flex-wrap gap-2">
            {selected ? (
              <Button
                type="button"
                size="sm"
                disabled={!ready || pending}
                onClick={() => onConnect(selected)}
              >
                {connecting === selected.id ? (
                  <LoaderCircle className="animate-spin" />
                ) : null}
                Connect {selected.account}
              </Button>
            ) : null}
            {adding ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAdding(false);
                  setInstallingFrom(null);
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      ) : connected && !failed && !authorizationRequired ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2"
          onClick={() => setAdding(true)}
        >
          <Plus />
          Connect another GitHub account
        </Button>
      ) : null}
      {actionError ? <FieldError>{actionError}</FieldError> : null}
      {linkError ? <FieldError>{linkError}</FieldError> : null}

      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect {confirming?.account}?</DialogTitle>
            <DialogDescription>
              Gradiated stops using its repositories. The app stays installed on
              GitHub until you uninstall it there.
            </DialogDescription>
          </DialogHeader>
          {confirming && live.get(confirming.id) ? (
            <a
              href={live.get(confirming.id)!.manage_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              Manage the app on GitHub
              <ExternalLink className="size-3" />
            </a>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirming(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() => {
                if (confirming)
                  onDisconnect(confirming.id, () => setConfirming(null));
              }}
            >
              {disconnecting !== null ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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

const SLACK_STATUS = {
  pending: { label: "Invite not sent", tone: "warning" },
  active: { label: "Invite sent", tone: "success" },
} as const;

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
  onInvited: () => Promise<unknown> | void;
}) => {
  const slack = onboarding?.slack ?? null;
  const [recipient, setRecipient] = useState(slack?.invited_email ?? email);
  const [channelName, setChannelName] = useState<string | null>(null);

  return (
    <Row
      icon={<Hash className="size-4" strokeWidth={1.8} />}
      name="Slack"
      description="A shared Slack Connect channel with your Gradiated researcher."
      status={
        onboarding ? (
          <StatusBadge
            {...(slack
              ? SLACK_STATUS[slack.status]
              : { label: "Not connected", tone: "neutral" as const })}
          />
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
      ) : (
        <SlackConnectInvite
          organizationId={organizationId}
          company={organizationName}
          slack={slack}
          email={recipient}
          onEmailChange={setRecipient}
          channelName={channelName}
          onChannelNameChange={setChannelName}
          onInvited={onInvited}
          idPrefix="settings-slack"
        />
      )}
    </Row>
  );
};

import { CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";

import { ApiError } from "@/api/client";
import {
  createSlackInvitation,
  type EngineerOnboarding,
} from "@/api/engineer-onboarding";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  SLACK_CHANNEL_PATTERN,
  proposedSlackChannel,
  slackInvitationProblem,
} from "@/lib/engineer-onboarding";

const RESEND_AFTER_MS = 30_000;

const useResendCountdown = (invitedAt: string | null | undefined) => {
  const [now, setNow] = useState(() => Date.now());
  const availableAt = invitedAt ? Date.parse(invitedAt) + RESEND_AFTER_MS : 0;
  const seconds = Math.max(0, Math.ceil((availableAt - now) / 1000));

  useEffect(() => {
    if (seconds === 0) return;

    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds, now]);

  return seconds;
};

/**
 * Opens the organization's Slack Connect channel and invites an email to it,
 * then shows the invitation and resends it. Post-training onboarding and
 * Settings → Integrations share it; each keeps the email and channel name.
 *
 * `channelName` is null until a new channel needs another name (the proposed
 * one was taken); the first invitation creates the channel.
 */
export const SlackConnectInvite = ({
  organizationId,
  company,
  slack,
  email,
  onEmailChange,
  channelName,
  onChannelNameChange,
  onInvited,
  idPrefix = "slack",
}: {
  organizationId: string;
  company: string;
  slack: EngineerOnboarding["slack"];
  email: string;
  onEmailChange: (email: string) => void;
  channelName: string | null;
  onChannelNameChange: (name: string) => void;
  onInvited: () => Promise<unknown> | void;
  idPrefix?: string;
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const recipient = email.trim().toLowerCase();
  const validRecipient = z.email().safeParse(recipient).success;
  const renaming = !slack && channelName !== null;
  const channel =
    slack?.channel_name ?? channelName ?? proposedSlackChannel(company);
  const validChannel =
    SLACK_CHANNEL_PATTERN.test(channel) && channel.length <= 80;
  // Invited, and to the address the form now names.
  const sent =
    slack?.status === "active" &&
    slack.invited_email?.toLowerCase() === recipient;
  const resendIn = useResendCountdown(slack?.invited_at);

  const send = async () => {
    if (busy || !validRecipient || !validChannel) return;

    setBusy(true);
    setError("");
    try {
      await createSlackInvitation(organizationId, {
        email: recipient,
        channelName: renaming ? channel : undefined,
      });
      await onInvited();
    } catch (cause) {
      const problem = slackInvitationProblem(
        cause instanceof ApiError ? cause.code : undefined,
      );
      if (problem?.renameChannel) onChannelNameChange(channel);

      setError(
        problem?.message ??
          (cause instanceof Error
            ? cause.message
            : "Could not send the Slack invitation. Try again later."),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {sent ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="flex items-start gap-2 text-sm">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              <span className="min-w-0 break-words">
                Invite sent to {recipient} ·{" "}
                <strong className="font-medium">#{channel}</strong>
              </span>
            </p>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0"
              disabled={busy || resendIn > 0}
              onClick={() => void send()}
            >
              {busy
                ? "Resending…"
                : resendIn > 0
                  ? `Resend in ${resendIn}s`
                  : "Resend invite"}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Accept the invitation in Slack or your inbox. Your workspace may
            require admin approval.
          </p>
        </div>
      ) : (
        <p className="text-sm leading-6 text-muted-foreground">
          We’ll {slack ? "use" : "open"}{" "}
          <strong className="font-medium text-foreground">#{channel}</strong> in
          Slack Connect and invite you.
        </p>
      )}
      {renaming ? (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-channel`}>
            Slack channel name
          </FieldLabel>
          <Input
            id={`${idPrefix}-channel`}
            type="text"
            maxLength={80}
            value={channel}
            disabled={busy}
            aria-invalid={Boolean(error) || !validChannel}
            onChange={(event) => {
              onChannelNameChange(event.target.value);
              setError("");
            }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <FieldDescription>
            Use ext-your-team-gradiated with lowercase letters, numbers and
            hyphens.
          </FieldDescription>
        </Field>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <Field className="min-w-60 flex-1">
          <FieldLabel htmlFor={`${idPrefix}-email`}>
            Slack invite email
          </FieldLabel>
          <Input
            id={`${idPrefix}-email`}
            type="email"
            maxLength={200}
            value={email}
            disabled={busy}
            onChange={(event) => {
              setError("");
              onEmailChange(event.target.value);
            }}
            autoComplete="email"
          />
        </Field>
        {sent ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={busy || !validRecipient || !validChannel}
            onClick={() => void send()}
          >
            {busy ? "Sending invite…" : "Send invite"}
          </Button>
        )}
      </div>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
};

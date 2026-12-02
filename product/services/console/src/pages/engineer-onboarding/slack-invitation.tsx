import type { EngineerOnboarding } from "@/api/engineer-onboarding";
import { SlackConnectInvite } from "@/components/integrations/slack-connect";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type {
  OnboardingAccount,
  OnboardingDraft,
} from "@/lib/engineer-onboarding";

export const SlackInvitation = ({
  account,
  server,
  draft,
  patch,
  onInvited,
}: {
  account: OnboardingAccount;
  server: EngineerOnboarding;
  draft: OnboardingDraft;
  patch: (values: Partial<OnboardingDraft>) => void;
  onInvited: () => Promise<unknown>;
}) => {
  if (draft.channel === "email")
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm leading-6 text-muted-foreground">
          We’ll email{" "}
          <strong className="font-medium text-foreground">
            {account.email}
          </strong>
          . If you can use Slack later, tell your researcher and we’ll open a
          channel.
        </p>
        <EmailFallback draft={draft} patch={patch} />
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <SlackConnectInvite
        organizationId={account.organizationId}
        company={account.company}
        slack={server.slack}
        email={draft.slackEmail ?? account.email}
        onEmailChange={(slackEmail) => patch({ slackEmail })}
        channelName={draft.slackChannelName}
        onChannelNameChange={(slackChannelName) => patch({ slackChannelName })}
        onInvited={onInvited}
      />
      <EmailFallback draft={draft} patch={patch} />
    </div>
  );
};

const EmailFallback = ({
  draft,
  patch,
}: {
  draft: OnboardingDraft;
  patch: (values: Partial<OnboardingDraft>) => void;
}) => (
  <Field orientation="horizontal">
    <Checkbox
      id="email-fallback"
      checked={draft.channel === "email"}
      onCheckedChange={(checked) =>
        patch({ channel: checked === true ? "email" : "slack" })
      }
    />
    <FieldLabel htmlFor="email-fallback" className="font-normal">
      Our team can’t use Slack, so use email instead.
    </FieldLabel>
  </Field>
);

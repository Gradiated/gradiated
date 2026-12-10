import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Navigate,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { LoaderCircle } from "@/components/pixel-icons";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { updateOrganization, type CurrentUser } from "@/api/queries";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { AuthCard } from "@/components/auth-card";
import { PixelArrow } from "@/onboarding/pixel-arrow";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCurrentUser, useSession } from "@/hooks/use-session";
import {
  OrganizationSlugField,
  useFollowingSlug,
} from "@/components/organization-slug-field";
import { httpStatus } from "@/lib/errors";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import {
  organizationToOnboard,
  organizationToRevisit,
  suggestedOrganizationName,
} from "@/lib/onboarding";
import { POST_TRAINING_JOURNEY } from "@/lib/login-search";
import { queryKeys } from "@/lib/query-keys";
import { LoadFailed } from "@/pages/console-page";
import {
  chooseAccount,
  parseOnboardingSearch,
} from "@/lib/engineer-onboarding";
import { Split } from "@/onboarding/split";
import { Stage } from "@/onboarding/stage";
import { WelcomeScreen } from "@/onboarding/welcome-screen";
import { PostTrainingOnboarding } from "@/pages/engineer-onboarding/post-training-onboarding";
import { useWorkspaceSelection } from "@/store/workspace-selection";

export const OnboardingPage = () => {
  // Search params the route does not validate still reach useSearch from the
  // root, so parse again rather than trust them.
  const {
    journey,
    organization: requestedOrganization,
    from,
    next,
    step,
  } = parseOnboardingSearch(useSearch({ from: "/onboarding" }));
  const router = useRouter();
  const navigate = useNavigate();
  const client = useQueryClient();
  const selectOrganization = useWorkspaceSelection((s) => s.selectOrganization);
  const selectWorkspace = useWorkspaceSelection((s) => s.selectWorkspace);
  const postTraining = journey === POST_TRAINING_JOURNEY;
  const { user, signOut } = useSession();
  const me = useCurrentUser();
  const [onboarded, setOnboarded] = useState<string>();
  const [welcomed, setWelcomed] = useState(false);
  const finishWelcome = useCallback(() => setWelcomed(true), []);
  const [setUp, setSetUp] = useState(false);
  const [saving, setSaving] = useState(false);
  /* Post-training sets up only the organization it will use: none until one
     is picked from several, and only an active one the user administers. */
  const choice =
    postTraining && user ? chooseAccount(user, requestedOrganization) : null;
  /* Back from the quickstart, until the organization is saved again. */
  const revisiting = step === "organization" && !postTraining && !setUp;
  const organization = !choice
    ? revisiting
      ? organizationToRevisit(user, requestedOrganization)
      : organizationToOnboard(user, requestedOrganization)
    : choice.kind === "ready"
      ? organizationToOnboard(user, choice.account.organizationId)
      : undefined;

  const skipMutation = useMutation({
    mutationFn: (organizationId: string) =>
      updateOrganization(organizationId, { onboarding_completed: true }),
    meta: { errorMessage: "Could not skip onboarding. Try again." },
    onSuccess: (updated) => {
      client.setQueryData<CurrentUser>(
        queryKeys.me,
        (current) =>
          current && {
            ...current,
            organizations: current.organizations.map((row) =>
              row.id === updated.id ? updated : row,
            ),
          },
      );
      if (next) {
        router.history.replace(next);
        return;
      }
      selectOrganization(updated.id);
      selectWorkspace(updated.default_workspace_id);
      void navigate({ to: "/tasks" });
    },
  });

  const shouldResumeNext = Boolean(
    user && !organization && !postTraining && next,
  );
  useEffect(() => {
    if (shouldResumeNext && next) router.history.replace(next);
  }, [shouldResumeNext, next, router]);

  if (me.isError && httpStatus(me.error) !== 401)
    return (
      <main className="grid min-h-svh place-items-center bg-muted">
        <LoadFailed
          subject="your account"
          retrying={me.isFetching}
          onRetry={() => void me.refetch()}
        />
      </main>
    );

  if (!user)
    return (
      <main className="grid min-h-svh place-items-center bg-muted">
        <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
      </main>
    );

  if (!organization && !postTraining) {
    if (next)
      return (
        <main className="grid min-h-svh place-items-center bg-muted">
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
        </main>
      );
    return (
      <Navigate to={setUp && TRAINING_AVAILABLE ? "/quickstart" : "/tasks"} />
    );
  }

  /* Skipping marks onboarding completed on the organization so the user lands
     in the console (or resumes a pending `grad login` approval) across devices
     without local browser flags; they can still rename the org in Settings. */
  const skip = () => {
    if (skipMutation.isPending || saving) return;
    if (organization && !organization.onboarding_completed) {
      skipMutation.mutate(organization.id);
      return;
    }
    if (next) router.history.push(next);
    else if (revisiting && TRAINING_AVAILABLE)
      void navigate({ to: "/quickstart" });
    else void navigate({ to: "/tasks" });
  };

  return (
    <>
      <ImpersonationBanner user={user} />
      {organization && !postTraining && !welcomed && !revisiting ? (
        <WelcomeScreen
          userId={user.id}
          name={user.name}
          onStart={finishWelcome}
          onSkip={skip}
          skipping={skipMutation.isPending}
        />
      ) : organization && !postTraining ? (
        <Stage home={false} footer={false}>
          <Split
            pose="org"
            title="Organization setup"
            lede={
              <p>
                Your organization holds your team&apos;s workspaces, API keys
                and billing. You can change this later in Settings.
              </p>
            }
            actions={
              <button
                className="stage-link"
                data-caps
                disabled={skipMutation.isPending || saving}
                onClick={skip}
                type="button"
              >
                {revisiting ? "Back to quickstart" : "Do this later"}
                <PixelArrow />
              </button>
            }
          >
            <Card className="stage-card overflow-hidden p-0">
              <CardContent className="p-0">
                <OrganizationSetup
                  key={organization.id}
                  stage
                  user={user}
                  organization={organization}
                  next={next}
                  busy={skipMutation.isPending}
                  onPendingChange={setSaving}
                  onSetUp={() => setSetUp(true)}
                  onOnboarded={undefined}
                  onSignOut={() => void signOut()}
                />
              </CardContent>
            </Card>
          </Split>
        </Stage>
      ) : organization ? (
        <AuthCard>
          <OrganizationSetup
            key={organization.id}
            user={user}
            organization={organization}
            next={next}
            busy={skipMutation.isPending}
            onPendingChange={setSaving}
            onSetUp={() => setSetUp(true)}
            onOnboarded={setOnboarded}
            onSignOut={() => void signOut()}
          />
        </AuthCard>
      ) : (
        <PostTrainingOnboarding
          user={user}
          organization={requestedOrganization ?? onboarded}
          from={from}
        />
      )}
    </>
  );
};

const OrganizationSetup = ({
  stage = false,
  user,
  organization,
  next,
  busy = false,
  onPendingChange,
  onSetUp,
  onSignOut,
  onOnboarded,
}: {
  stage?: boolean;
  user: CurrentUser;
  organization: CurrentUser["organizations"][number];
  next?: string | undefined;
  busy?: boolean;
  onPendingChange?: (pending: boolean) => void;
  onSetUp: () => void;
  onSignOut: () => void;
  onOnboarded: ((organizationId: string) => void) | undefined;
}) => {
  const domain = user.company_email_domain;
  const [name, setName] = useState(() =>
    organization.onboarding_completed
      ? organization.name
      : suggestedOrganizationName(domain),
  );
  const slug = useFollowingSlug(
    name,
    organization.onboarding_completed ? organization.slug : undefined,
  );
  /* On a revisit, keep the organization's saved joining policy: renaming
     it mustn't quietly turn auto-join back on. */
  const revisit = organization.onboarding_completed;
  const savedAutoJoin = organization.auto_join_domain !== null;
  const [autoJoin, setAutoJoin] = useState(() =>
    revisit ? savedAutoJoin : true,
  );
  const autoJoinDomain =
    revisit && savedAutoJoin ? organization.auto_join_domain : domain;
  const selected = useWorkspaceSelection((s) => s.organizationId);
  const client = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const selectOrganization = useWorkspaceSelection((s) => s.selectOrganization);
  const selectWorkspace = useWorkspaceSelection((s) => s.selectWorkspace);

  const save = useMutation({
    mutationFn: () =>
      updateOrganization(organization.id, {
        name: name.trim(),
        slug: slug.slug,
        /* First setup sets the policy. A revisit sends it only if the
           checkbox changed: the saved domain may not be this admin's. */
        ...(autoJoinDomain && (!revisit || autoJoin !== savedAutoJoin)
          ? { auto_join_domain: autoJoin ? autoJoinDomain : null }
          : {}),
        onboarding_completed: true,
      }),
    onMutate: () => onPendingChange?.(true),
    onSettled: () => onPendingChange?.(false),
    onSuccess: async (updated) => {
      onSetUp();
      onOnboarded?.(updated.id);
      client.setQueryData<CurrentUser>(
        queryKeys.me,
        (current) =>
          current && {
            ...current,
            organizations: current.organizations.map((row) =>
              row.id === updated.id ? updated : row,
            ),
          },
      );
      /* Back in the organization already being worked in, keep its
         workspace (the quickstart may be running in another one). */
      if (!revisit || selected !== updated.id) {
        selectOrganization(updated.id);
        selectWorkspace(updated.default_workspace_id);
      }
      if (onOnboarded) return;

      if (next) {
        router.history.push(next);
        return;
      }

      await navigate({ to: TRAINING_AVAILABLE ? "/quickstart" : "/tasks" });
    },
  });

  const disabled = save.isPending || busy;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim() && !slug.error && !disabled) save.mutate();
  };

  return (
    <form className="p-6 md:p-9" onSubmit={submit}>
      <FieldGroup>
        <div className="flex flex-col gap-2">
          {stage ? (
            <>
              <h2 className="text-2xl font-bold tracking-tight">
                Set up your org
              </h2>
              <p className="leading-6 text-muted-foreground">
                Name it after your company, or yourself if it&apos;s just you.
              </p>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-bold tracking-tight">
                Set up your organization
              </h1>
              <p className="text-sm leading-6 text-muted-foreground">
                Your organization holds your team&apos;s workspaces, API keys
                and billing. You can change this later in Settings.
              </p>
            </>
          )}
        </div>
        <Field>
          <FieldLabel htmlFor="organization-name">Organization name</FieldLabel>
          <Input
            id="organization-name"
            name="scopeLabel"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Acme Inc"
            maxLength={200}
            required
            autoFocus
            autoComplete="off"
            data-1p-ignore="true"
            disabled={disabled}
          />
          {autoJoinDomain ? null : (
            <FieldDescription>
              Your company or project name. Just you? Use your own name.
            </FieldDescription>
          )}
        </Field>
        <OrganizationSlugField
          id="organization-slug"
          slug={slug}
          disabled={disabled}
        />
        {autoJoinDomain ? (
          <Field
            orientation="horizontal"
            className="rounded-lg border bg-muted/30 p-4"
          >
            <Checkbox
              id="auto-join"
              checked={autoJoin}
              onCheckedChange={(checked) => setAutoJoin(checked === true)}
              disabled={disabled}
            />
            <FieldContent>
              <FieldLabel htmlFor="auto-join">
                Let anyone with an @{autoJoinDomain} email join
              </FieldLabel>
              <FieldDescription>
                Teammates who sign in with a verified{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                  @{autoJoinDomain}
                </code>{" "}
                address are added to {name.trim() || "your organization"} as
                members automatically.
              </FieldDescription>
            </FieldContent>
          </Field>
        ) : null}
        {save.error ? <FieldError>{save.error.message}</FieldError> : null}
        <Field>
          <Button
            type="submit"
            className="w-full"
            disabled={!name.trim() || slug.error !== null || disabled}
          >
            {save.isPending ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : null}
            Continue
            {save.isPending ? null : <PixelArrow />}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Signed in as {user.email} ·{" "}
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={onSignOut}
            >
              Not you?
            </button>
          </p>
        </Field>
      </FieldGroup>
    </form>
  );
};

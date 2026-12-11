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
import { queryKeys } from "@/lib/query-keys";
import { LoadFailed } from "@/pages/console-page";
import { parseOnboardingSearch } from "@/lib/engineer-onboarding";
import { Split } from "@/onboarding/split";
import { Stage } from "@/onboarding/stage";
import { WelcomeScreen } from "@/onboarding/welcome-screen";
import { useWorkspaceSelection } from "@/store/workspace-selection";

export const OnboardingPage = () => {
  // Search params the route does not validate still reach useSearch from the
  // root, so parse again rather than trust them.
  const {
    organization: requestedOrganization,
    next,
    step,
  } = parseOnboardingSearch(useSearch({ from: "/onboarding" }));
  const router = useRouter();
  const navigate = useNavigate();
  const { user, signOut } = useSession();
  const me = useCurrentUser();
  const [welcomed, setWelcomed] = useState(false);
  const finishWelcome = useCallback(() => setWelcomed(true), []);
  const [setUp, setSetUp] = useState(false);
  /* Back from the quickstart, until the organization is saved again. */
  const revisiting = step === "organization" && !setUp;
  const organization = revisiting
    ? organizationToRevisit(user, requestedOrganization)
    : organizationToOnboard(user, requestedOrganization);

  const shouldResumeNext = Boolean(user && !organization && next);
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

  if (!organization) {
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

  return (
    <>
      <ImpersonationBanner user={user} />
      {!welcomed && !revisiting ? (
        <WelcomeScreen
          userId={user.id}
          name={user.name}
          onStart={finishWelcome}
        />
      ) : (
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
            {...(revisiting && TRAINING_AVAILABLE
              ? {
                  actions: (
                    <button
                      className="stage-link"
                      data-caps
                      onClick={() => void navigate({ to: "/quickstart" })}
                      type="button"
                    >
                      Back to quickstart
                      <PixelArrow />
                    </button>
                  ),
                }
              : {})}
          >
            <Card className="stage-card overflow-hidden p-0">
              <CardContent className="p-0">
                <OrganizationSetup
                  key={organization.id}
                  user={user}
                  organization={organization}
                  next={next}
                  onSetUp={() => setSetUp(true)}
                  onSignOut={() => void signOut()}
                />
              </CardContent>
            </Card>
          </Split>
        </Stage>
      )}
    </>
  );
};

const OrganizationSetup = ({
  user,
  organization,
  next,
  onSetUp,
  onSignOut,
}: {
  user: CurrentUser;
  organization: CurrentUser["organizations"][number];
  next?: string | undefined;
  onSetUp: () => void;
  onSignOut: () => void;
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
    onSuccess: async (updated) => {
      onSetUp();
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

      if (next) {
        router.history.push(next);
        return;
      }

      await navigate({ to: TRAINING_AVAILABLE ? "/quickstart" : "/tasks" });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim() && !slug.error && !save.isPending) save.mutate();
  };

  return (
    <form className="p-6 md:p-9" onSubmit={submit}>
      <FieldGroup>
        <div className="flex flex-col gap-2">
          <h2 className="text-2xl font-bold tracking-tight">Set up your org</h2>
          <p className="leading-6 text-muted-foreground">
            Name it after your company, or yourself if it&apos;s just you.
          </p>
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
            disabled={save.isPending}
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
          disabled={save.isPending}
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
              disabled={save.isPending}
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
            disabled={!name.trim() || slug.error !== null || save.isPending}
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

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Navigate,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { updateOrganization, type CurrentUser } from "@/api/queries";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { AuthCard } from "@/components/auth-card";
import { BrandFrame, journeyItems, RailList } from "@/components/brand-frame";
import { PixelArrow } from "@/components/pixel-arrow";
import { Button } from "@/components/ui/button";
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
  suggestedOrganizationName,
} from "@/lib/onboarding";
import { POST_TRAINING_JOURNEY } from "@/lib/login-search";
import { queryKeys } from "@/lib/query-keys";
import { LoadFailed } from "@/pages/console-page";
import {
  chooseAccount,
  parseOnboardingSearch,
} from "@/lib/engineer-onboarding";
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
  } = parseOnboardingSearch(useSearch({ from: "/onboarding" }));
  const router = useRouter();
  const postTraining = journey === POST_TRAINING_JOURNEY;
  const { user, signOut } = useSession();
  const me = useCurrentUser();
  const [onboarded, setOnboarded] = useState<string>();
  const [welcomed, setWelcomed] = useState(false);
  const finishWelcome = useCallback(() => setWelcomed(true), []);
  const [setUp, setSetUp] = useState(false);
  /* Post-training sets up only the organization it will use: none until one
     is picked from several, and only an active one the user administers. */
  const choice =
    postTraining && user ? chooseAccount(user, requestedOrganization) : null;
  const organization = !choice
    ? organizationToOnboard(user, requestedOrganization)
    : choice.kind === "ready"
      ? organizationToOnboard(user, choice.account.organizationId)
      : undefined;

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
      <Navigate to={setUp && TRAINING_AVAILABLE ? "/quickstart" : "/models"} />
    );
  }

  return (
    <>
      <ImpersonationBanner user={user} />
      {organization && !postTraining && !welcomed ? (
        <Welcome onContinue={finishWelcome} />
      ) : organization ? (
        <AuthCard journey={1}>
          <OrganizationSetup
            user={user}
            organization={organization}
            next={next}
            onSetUp={() => setSetUp(true)}
            onOnboarded={postTraining ? setOnboarded : undefined}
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

const WELCOME_MS = 4_500;

const rise = (delay: number) => ({ animationDelay: `${delay}ms` });

const Welcome = ({ onContinue }: { onContinue: () => void }) => {
  useEffect(() => {
    const timer = setTimeout(onContinue, WELCOME_MS);

    return () => clearTimeout(timer);
  }, [onContinue]);

  return (
    <BrandFrame
      className="relative overflow-hidden"
      rail={<RailList title="Getting started" items={journeyItems(1)} />}
    >
      <div aria-hidden className="brand-lattice brand-fade absolute inset-0" />
      <div className="relative flex flex-1 flex-col justify-center px-8 py-16 md:px-16 lg:px-24">
        <p className="brand-caps brand-rise text-muted-foreground">
          Your account is ready
        </p>
        <h1 className="brand-display mt-6">
          <span className="brand-rise block" style={rise(150)}>
            Welcome to
          </span>
          <span className="brand-rise block" style={rise(300)}>
            Gradiated.
          </span>
        </h1>
        <p
          className="brand-lede brand-rise mt-6 max-w-[34ch]"
          style={rise(550)}
        >
          Small models that do one thing really well. In a few minutes
          you&apos;ll have trained and deployed your first.
        </p>
        <div className="brand-rise mt-10 w-fit" style={rise(800)}>
          <Button size="lg" onClick={onContinue}>
            Get started
            <PixelArrow />
          </Button>
          <div aria-hidden className="mt-3 h-px bg-border">
            <div
              className="brand-fill h-px bg-foreground"
              style={{ animationDuration: `${WELCOME_MS}ms` }}
            />
          </div>
        </div>
      </div>
    </BrandFrame>
  );
};

const OrganizationSetup = ({
  user,
  organization,
  next,
  onSetUp,
  onSignOut,
  onOnboarded,
}: {
  user: CurrentUser;
  organization: CurrentUser["organizations"][number];
  next?: string | undefined;
  onSetUp: () => void;
  onSignOut: () => void;
  onOnboarded: ((organizationId: string) => void) | undefined;
}) => {
  const domain = user.company_email_domain;
  const [name, setName] = useState(suggestedOrganizationName(domain));
  const slug = useFollowingSlug(name);
  const [autoJoin, setAutoJoin] = useState(true);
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
        ...(domain ? { auto_join_domain: autoJoin ? domain : null } : {}),
        onboarding_completed: true,
      }),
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
      selectOrganization(updated.id);
      selectWorkspace(updated.default_workspace_id);
      if (onOnboarded) return;

      if (next) {
        router.history.push(next);
        return;
      }

      if (TRAINING_AVAILABLE) return;

      await navigate({ to: "/models", search: { welcome: true } });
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
          <h1 className="text-2xl font-bold tracking-tight">
            Set up your organization
          </h1>
          <p className="text-sm leading-6 text-muted-foreground">
            Your organization holds your team&apos;s workspaces, API keys and
            billing. You can change this later in Settings.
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
          {domain ? null : (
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
        {domain ? (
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
                Let anyone with an @{domain} email join
              </FieldLabel>
              <FieldDescription>
                Teammates who sign in with a verified{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                  @{domain}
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

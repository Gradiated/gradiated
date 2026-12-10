import { Navigate, useRouter } from "@tanstack/react-router";
import { RefreshCw } from "@/components/pixel-icons";
import { useEffect, type ComponentProps, type ReactNode } from "react";
import { analytics, setAnalyticsScope } from "@/lib/analytics";

import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { useProductContext } from "@/hooks/use-product-context";
import { nextPath } from "@/lib/login-search";
import { onboardingSkipped, organizationToOnboard } from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import { SettingsNav } from "@/pages/settings/settings-layout";

/* One width for every page, so titles and content start at the same x
   whichever page you're on. */
const PAGE_WIDTH = "max-w-7xl";

export const ConsolePage = ({
  page,
  title,
  badge,
  description,
  actions,
  back,
  inSettings = false,
  children,
}: {
  page: ComponentProps<typeof AppShell>["activePage"];
  title: string;
  badge?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
  /* Usage, Logs and Billing live in Settings: they keep their own URL and
     header, under Settings' title and beside its menu. */
  inSettings?: boolean;
  children: ReactNode;
}) => {
  const router = useRouter();
  const context = useProductContext();
  const { user, organizationId, workspaceId, workspaces } = context;
  const isDefault =
    workspaces.find((workspace) => workspace.id === workspaceId)?.is_default ??
    false;

  useEffect(() => {
    if (!user || !organizationId || !workspaceId) return;

    setAnalyticsScope(user.id, organizationId, workspaceId, isDefault);
  }, [user?.id, organizationId, workspaceId, isDefault]);

  const pendingOrganization = organizationToOnboard(user);
  if (
    pendingOrganization &&
    !onboardingSkipped(user?.id, pendingOrganization.id)
  ) {
    const next = nextPath(router.state.location.href);
    return next && next !== "/" && next !== "/api-keys" ? (
      <Navigate to="/onboarding" search={{ next }} />
    ) : (
      <Navigate to="/onboarding" />
    );
  }

  return (
    <AppShell
      user={context.user}
      organizationId={context.organizationId}
      workspaces={context.workspaces}
      workspaceId={context.workspaceId}
      onSelectOrganization={(id) => {
        analytics.track("organization_selected", { organization_id: id });
        context.selectOrganization(id);
      }}
      onSelectWorkspace={(id) => {
        analytics.track("workspace_selected", {
          organization_id: context.organizationId,
          workspace_id: id,
        });
        context.selectWorkspace(id);
      }}
      onSignOut={context.signOut}
      activePage={page}
      pageTitle={title}
    >
      <main className="min-w-0 flex-1 px-5 py-8 lg:px-10 lg:py-10">
        <div className={cn("mx-auto w-full", PAGE_WIDTH)}>
          {back}
          {inSettings ? (
            <>
              <h1 className="mb-7 text-3xl leading-none font-semibold tracking-[-0.035em]">
                Settings
              </h1>
              <div className="flex flex-col gap-7 md:flex-row md:gap-10">
                <SettingsNav />
                <div className="min-w-0 flex-1">
                  <SettingsPageHeader
                    title={title}
                    badge={badge}
                    description={description}
                    actions={actions}
                  />
                  {children}
                </div>
              </div>
            </>
          ) : (
            <>
              <PageHeader
                title={title}
                badge={badge}
                description={description}
                actions={actions}
              />
              {children}
            </>
          )}
        </div>
      </main>
    </AppShell>
  );
};

type HeaderProps = {
  title: string;
  badge?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
};

const PageHeader = ({ title, badge, description, actions }: HeaderProps) => (
  <div className="mb-7 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-3xl leading-none font-semibold tracking-[-0.035em] break-words">
          {title}
        </h1>
        {badge}
      </div>
      {description ? (
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      ) : null}
    </div>
    {actions ? (
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    ) : null}
  </div>
);

/* The settings pages' own header (as SettingsHeader), with room for actions. */
const SettingsPageHeader = ({
  title,
  badge,
  description,
  actions,
}: HeaderProps) => (
  <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {badge}
      </div>
      {description ? (
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      ) : null}
    </div>
    {actions ? (
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    ) : null}
  </div>
);

export const LoadFailed = ({
  subject,
  retrying,
  onRetry,
  className,
}: {
  subject: string;
  retrying: boolean;
  onRetry: () => void;
  className?: string;
}) => (
  <div
    role="alert"
    className={cn(
      "grid min-h-48 place-items-center px-6 text-center",
      className,
    )}
  >
    <div>
      <p className="text-sm font-medium">Could not load {subject}.</p>
      <Button
        variant="outline"
        size="sm"
        className="mt-3 text-foreground"
        disabled={retrying}
        onClick={onRetry}
      >
        <RefreshCw className={retrying ? "animate-spin" : ""} />
        Retry
      </Button>
    </div>
  </div>
);

import { LoaderCircle } from "@/components/pixel-icons";
import type { CSSProperties, ReactNode } from "react";

import type { CurrentUser, Workspace } from "@/api/queries";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import {
  ONBOARDING_BANNER_HEIGHT,
  OnboardingBanner,
  onboardingTasks,
} from "@/components/onboarding-banner";
import { AppSidebar } from "@/components/app-sidebar";
import { NotificationsBell } from "@/components/notifications-bell";
import { Button } from "@/components/ui/button";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { useWorkspaceList } from "@/hooks/use-product-context";
import { useCurrentUser, type SignOutResult } from "@/hooks/use-session";
import { httpStatus } from "@/lib/errors";

export const AppShell = ({
  user,
  organizationId,
  workspaces,
  workspaceId,
  onSelectOrganization,
  onSelectWorkspace,
  onSignOut,
  pageTitle,
  children,
}: {
  user: CurrentUser | undefined;
  organizationId: string;
  workspaces: Workspace[];
  workspaceId: string;
  onSelectOrganization: (organizationId: string) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSignOut: () => Promise<SignOutResult>;
  activePage:
    | "api-keys"
    | "billing"
    | "logs"
    | "playground"
    | "tasks"
    | "training"
    | "usage"
    | "settings"
    | "admin";
  pageTitle: string;
  children: ReactNode;
}) => {
  const me = useCurrentUser();
  const workspaceList = useWorkspaceList(organizationId);
  const failed = [me, workspaceList].find(
    (query) => query.isError && httpStatus(query.error) !== 401,
  );

  if (failed) {
    return (
      <main className="grid min-h-svh place-items-center p-6">
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          Could not load your account.
          <Button
            variant="outline"
            size="sm"
            onClick={() => void failed.refetch()}
          >
            Retry
          </Button>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="grid min-h-svh place-items-center">
        <LoaderCircle
          aria-label="Loading"
          className="size-5 animate-spin text-muted-foreground"
        />
      </main>
    );
  }

  const onboarding = onboardingTasks(user, organizationId, workspaceId);

  return (
    <div
      style={
        {
          "--onboarding-banner": onboarding ? ONBOARDING_BANNER_HEIGHT : "0px",
        } as CSSProperties
      }
    >
      {onboarding ? <OnboardingBanner tasks={onboarding} /> : null}
      <SidebarProvider className="min-h-[calc(100svh-var(--onboarding-banner))]">
        <AppSidebar
          user={user}
          organizationId={organizationId}
          workspaces={workspaces}
          workspaceId={workspaceId}
          onSelectOrganization={onSelectOrganization}
          onSelectWorkspace={onSelectWorkspace}
          onSignOut={onSignOut}
        />
        <SidebarInset>
          <ImpersonationBanner user={user} />
          <header className="flex h-16 shrink-0 items-center gap-2 border-b bg-background transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
            <div className="flex items-center gap-2 px-4">
              <SidebarTrigger className="-ml-1" />
              <Separator orientation="vertical" className="mr-2 h-4" />
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem>
                    <BreadcrumbPage>{pageTitle}</BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>
            <NotificationsBell />
          </header>
          {children}
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
};

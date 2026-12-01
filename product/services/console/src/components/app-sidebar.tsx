import NiceModal from "@ebay/nice-modal-react";
import { Link, useMatchRoute, type LinkProps } from "@tanstack/react-router";
import {
  Boxes,
  Building2,
  ChartColumn,
  ChartNoAxesCombined,
  Check,
  ChevronsUpDown,
  CircleDollarSign,
  Database,
  FlaskConical,
  FlaskRound,
  KeyRound,
  LogOut,
  Logs,
  MessagesSquare,
  Package,
  PackageOpen,
  Plus,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import {
  createOrganization,
  createWorkspace,
  type CurrentUser,
  type Workspace,
} from "@/api/queries";
import { CreateNameDialog } from "@/components/create-name-dialog";
import { CreateOrganizationDialog } from "@/components/create-organization-dialog";
import { Logo } from "@/components/logo";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { useTrainingAvailable } from "@/lib/grad/config";
import { canManageOrganization } from "@/lib/roles";
import { useScopeCreation } from "@/hooks/use-product-context";
import type { SignOutResult } from "@/hooks/use-session";

interface NavGroup {
  label: string;
  items: {
    to: NonNullable<LinkProps["to"]>;
    label: string;
    icon: LucideIcon;
    activeRoutes?: readonly NonNullable<LinkProps["to"]>[];
  }[];
}

export const TRAINING_ITEMS: NavGroup["items"] = [
  { to: "/training/datasets", label: "Datasets", icon: Database },
  { to: "/training/environments", label: "Environments", icon: Boxes },
  {
    to: "/training/runs",
    label: "Runs",
    icon: FlaskRound,
    activeRoutes: ["/training/runs", "/training/trainers"],
  },
  { to: "/training/evals", label: "Evals", icon: ChartColumn },
  { to: "/training/artifacts", label: "Artifacts", icon: Package },
  { to: "/training/playground", label: "Playground", icon: MessagesSquare },
  { to: "/training/usage", label: "Usage", icon: CircleDollarSign },
  { to: "/training/settings", label: "Settings", icon: SlidersHorizontal },
];

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Research",
    items: [{ to: "/tasks", label: "Training", icon: FlaskConical }],
  },
  {
    label: "Inference",
    items: [
      { to: "/models", label: "Models", icon: PackageOpen },
      { to: "/playground", label: "Playground", icon: MessagesSquare },
      { to: "/api-keys", label: "API keys", icon: KeyRound },
      { to: "/usage", label: "Usage", icon: ChartNoAxesCombined },
      { to: "/logs", label: "Logs", icon: Logs },
      { to: "/billing", label: "Billing", icon: WalletCards },
    ],
  },
];

export const AppSidebar = ({
  user,
  organizationId,
  workspaces,
  workspaceId,
  onSelectOrganization,
  onSelectWorkspace,
  onSignOut,
}: {
  user: CurrentUser | undefined;
  organizationId: string;
  workspaces: Workspace[];
  workspaceId: string;
  onSelectOrganization: (organizationId: string) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSignOut: () => Promise<SignOutResult>;
}) => {
  const { isMobile } = useSidebar();
  const matchRoute = useMatchRoute();
  const gradTraining = useTrainingAvailable() === true;
  const groups = gradTraining
    ? NAV_GROUPS.map((group) =>
        group.label === "Research"
          ? { ...group, items: [...group.items, ...TRAINING_ITEMS] }
          : group,
      )
    : NAV_GROUPS;
  const [signOutFailed, setSignOutFailed] = useState(false);
  const { organizationCreated, workspaceCreated } = useScopeCreation();
  const selectedWorkspace = workspaces.find(
    (workspace) => workspace.id === workspaceId,
  );

  const addWorkspace = () =>
    void NiceModal.show(CreateNameDialog, {
      title: "Create a workspace",
      label: "Workspace name",
      placeholder: "Production",
      submitLabel: "Create workspace",
      emptyMessage: "Enter a workspace name.",
      submit: async (name) => {
        workspaceCreated(await createWorkspace(organizationId, { name }));
      },
    });

  const signOut = async () => {
    setSignOutFailed((await onSignOut()) === "failed");
  };

  const addOrganization = () =>
    void NiceModal.show(CreateOrganizationDialog, {
      title: "Create an organization",
      submit: async (organization) => {
        await organizationCreated(await createOrganization(organization));
      },
    });

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                  aria-label="Workspace menu"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center">
                    <Logo className="size-6" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">
                    {selectedWorkspace?.name ?? "Select workspace"}
                  </span>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="min-w-56 rounded-lg"
                align="start"
                side={isMobile ? "bottom" : "right"}
                sideOffset={4}
              >
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  Workspaces
                </DropdownMenuLabel>
                {workspaces.map((workspace) => (
                  <SwitcherItem
                    key={workspace.id}
                    name={workspace.name}
                    selected={workspace.id === workspaceId}
                    onSelect={() => onSelectWorkspace(workspace.id)}
                  />
                ))}
                <DropdownMenuSeparator />
                <AddItem
                  label="Add workspace"
                  disabled={
                    !canManageOrganization(
                      user?.organizations.find(
                        (organization) => organization.id === organizationId,
                      ),
                    )
                  }
                  onSelect={addWorkspace}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {groups.map((group) => (
          <NavSection key={group.label} group={group} />
        ))}
      </SidebarContent>

      <SidebarFooter>
        {user?.is_staff && user.email_verified ? (
          <NavSection
            className="px-0"
            group={{
              label: "Staff",
              items: [
                { to: "/admin", label: "Admin portal", icon: ShieldCheck },
              ],
            }}
          />
        ) : null}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              tooltip="Settings"
              isActive={Boolean(matchRoute({ to: "/settings", fuzzy: true }))}
            >
              <Link to="/settings">
                <Settings />
                <span>Settings</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                  aria-label="Account menu"
                >
                  <Avatar className="size-8 rounded-lg">
                    <AvatarFallback className="rounded-lg bg-muted text-xs">
                      {initials(user?.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{user?.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {user?.email}
                    </span>
                  </span>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="min-w-56 rounded-lg"
                side={isMobile ? "bottom" : "right"}
                align="end"
                sideOffset={4}
              >
                <DropdownMenuLabel className="font-normal">
                  <div className="grid gap-1">
                    <span className="font-medium">{user?.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {user?.email}
                    </span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Building2 />
                    Change organization
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="min-w-56 rounded-lg">
                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                      Organizations
                    </DropdownMenuLabel>
                    {user?.organizations.map((organization) => (
                      <SwitcherItem
                        key={organization.id}
                        name={organization.name}
                        selected={organization.id === organizationId}
                        onSelect={() => onSelectOrganization(organization.id)}
                      />
                    ))}
                    <DropdownMenuSeparator />
                    <AddItem
                      label="Add organization"
                      onSelect={addOrganization}
                    />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className={signOutFailed ? "text-destructive" : undefined}
                  onSelect={(event) => {
                    event.preventDefault();
                    void signOut();
                  }}
                >
                  <LogOut />
                  {signOutFailed ? "Sign out failed. Retry" : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
};

const NavSection = ({
  group,
  className,
}: {
  group: NavGroup;
  className?: string;
}) => {
  const matchRoute = useMatchRoute();

  return (
    <SidebarGroup className={className}>
      <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {group.items.map(({ to, label, icon: Icon, activeRoutes }) => {
            const routes = activeRoutes ?? [to];
            const isActive = routes.some((routeTo) =>
              Boolean(matchRoute({ to: routeTo, fuzzy: true })),
            );

            return (
              <SidebarMenuItem key={to}>
                <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
                  <Link to={to}>
                    <Icon />
                    <span>{label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
};

const SwitcherItem = ({
  name,
  selected,
  onSelect,
}: {
  name: string;
  selected: boolean;
  onSelect: () => void;
}) => (
  <DropdownMenuItem className="gap-2 p-2" onSelect={onSelect}>
    <span className="grid size-7 place-items-center rounded-md border bg-background text-xs font-semibold">
      {name.slice(0, 1).toUpperCase()}
    </span>
    <span className="min-w-0 flex-1 truncate">{name}</span>
    {selected ? <Check className="size-4 text-muted-foreground" /> : null}
  </DropdownMenuItem>
);

const AddItem = ({
  label,
  disabled = false,
  onSelect,
}: {
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}) => (
  <DropdownMenuItem
    className="gap-2 p-2"
    disabled={disabled}
    onSelect={onSelect}
  >
    <span className="grid size-7 place-items-center rounded-md border bg-background">
      <Plus className="size-4" />
    </span>
    <span className="font-medium text-muted-foreground">{label}</span>
  </DropdownMenuItem>
);

const initials = (name: string | undefined) => {
  if (!name) return "G";

  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
};

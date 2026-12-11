import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";

import { LoginPage } from "@/pages/login-page";
import { OrganizationDetailPage } from "@/pages/organization-detail-page";
import { OrganizationsPage } from "@/pages/organizations-page";

const rootRoute = createRootRoute({ component: Outlet });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: OrganizationsPage,
});

const organizationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/organizations/$organizationId",
  component: OrganizationDetailPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  organizationRoute,
  loginRoute,
]);

export const createAdminRouter = (history?: RouterHistory) =>
  createRouter({ routeTree, ...(history ? { history } : {}) });

export const router = createAdminRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

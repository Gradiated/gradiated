import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useRouter } from "@tanstack/react-router";
import {
  ExternalLink,
  LoaderCircle,
  LogOut,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import {
  getCurrentUser,
  stopImpersonation,
  type CurrentUser,
} from "@/api/queries";
import { authClient } from "@/auth";
import { Logo } from "@/components/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { adminConfig } from "@/config";
import { errorMessage, httpStatus } from "@/lib/errors";

export const useAdminUser = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: getCurrentUser,
    refetchOnWindowFocus: true,
  });

export const LoadFailed = ({
  subject,
  retrying,
  onRetry,
}: {
  subject: string;
  retrying: boolean;
  onRetry: () => void;
}) => (
  <div
    role="alert"
    className="grid min-h-48 place-items-center px-6 text-center"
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

export const AdminShell = ({
  title,
  back,
  actions,
  children,
}: {
  title: string;
  back?: ReactNode;
  actions?: ReactNode;
  children: (user: CurrentUser) => ReactNode;
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const me = useAdminUser();

  const signOut = useMutation({
    mutationFn: async () => {
      const result = await authClient.signOut();
      if (result.error)
        throw new Error(result.error.message ?? "Sign-out failed.");
    },
    onSuccess: async () => {
      queryClient.clear();
      await router.navigate({ to: "/login", replace: true });
    },
    onError: (error) => toast.error(errorMessage(error, "Could not sign out.")),
  });

  const stop = useMutation({
    mutationFn: stopImpersonation,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (error) =>
      toast.error(
        errorMessage(error, "Could not return to your staff session."),
      ),
  });

  if (me.isError && httpStatus(me.error) === 401) {
    return <Navigate to="/login" replace />;
  }

  if (me.isError && !me.data) {
    return (
      <main className="grid min-h-svh place-items-center p-6">
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          Could not load your account.
          <Button variant="outline" size="sm" onClick={() => void me.refetch()}>
            Retry
          </Button>
        </div>
      </main>
    );
  }

  if (!me.data) {
    return (
      <main className="grid min-h-svh place-items-center">
        <LoaderCircle
          aria-label="Loading"
          className="size-5 animate-spin text-muted-foreground"
        />
      </main>
    );
  }

  const user = me.data;
  const isStaff = user.is_staff && user.email_verified;

  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-5 lg:px-8">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2.5 font-semibold">
              <Logo className="size-5" />
              <span>Gradiated</span>
            </Link>
            <Badge variant="secondary">Admin</Badge>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <a
              href={adminConfig.consoleUrl}
              className="hidden items-center gap-1.5 text-muted-foreground hover:text-foreground sm:inline-flex"
            >
              Console
              <ExternalLink className="size-3.5" />
            </a>
            <span className="hidden text-muted-foreground sm:inline">
              {user.email}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              <LogOut className="size-3.5" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8 lg:px-8 lg:py-10">
        {user.impersonated_by ? (
          <Card className="mx-auto max-w-lg">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldAlert className="size-5 text-amber-600" />
                Impersonation session active
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-muted-foreground">
              <p>
                You are currently viewing the console as{" "}
                <strong className="text-foreground">{user.email}</strong>.
                Return to your staff account before using the admin portal.
              </p>
              <Button disabled={stop.isPending} onClick={() => stop.mutate()}>
                {stop.isPending ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : null}
                Return to staff account
              </Button>
            </CardContent>
          </Card>
        ) : !isStaff ? (
          <Card className="mx-auto max-w-lg">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldAlert className="size-5 text-destructive" />
                Staff access required
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-muted-foreground">
              <p>
                Signed in as{" "}
                <strong className="text-foreground">{user.email}</strong>. This
                account does not have verified staff access to the admin portal.
              </p>
              <Button
                variant="outline"
                disabled={signOut.isPending}
                onClick={() => signOut.mutate()}
              >
                Sign out
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {back}
            <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <h1 className="text-3xl leading-none font-semibold tracking-[-0.035em] break-words">
                {title}
              </h1>
              {actions ? (
                <div className="flex shrink-0 items-center gap-2">
                  {actions}
                </div>
              ) : null}
            </div>
            {children(user)}
          </>
        )}
      </main>
    </div>
  );
};

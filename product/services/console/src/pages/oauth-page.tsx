import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useRouter } from "@tanstack/react-router";
import { Check, LoaderCircle } from "@/components/pixel-icons";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  decideOAuthDevice,
  getCurrentUser,
  getOAuthDevice,
  listWorkspaces,
  selectOAuthWorkspace,
  type CurrentUser,
} from "@/api/queries";
import { authClient } from "@/auth";
import { AuthCard } from "@/components/auth-card";
import { OptionSelect, type Option } from "@/components/option-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import {
  authorizeUrl,
  formatDeviceUserCode,
  GRAD_CLI_CLIENT_ID,
  normalizeDeviceUserCode,
  OAUTH_SCOPE_DESCRIPTIONS,
  oauthPostAuthDestination,
  organizationLabel,
} from "@/lib/oauth";
import { isQuickstartCompleted } from "@/lib/quickstart";
import { queryKeys } from "@/lib/query-keys";
import { Mascot } from "@/onboarding/mascot";
import { PixelArrow } from "@/onboarding/pixel-arrow";
import { Stage } from "@/onboarding/stage";
import { useWorkspaceSelection } from "@/store/workspace-selection";

const Loading = () => (
  <AuthCard>
    <div className="grid place-items-center p-10">
      <LoaderCircle
        aria-label="Loading"
        className="size-5 animate-spin text-muted-foreground"
      />
    </div>
  </AuthCard>
);

// The signed authorization query exactly as it arrived; the router's parsed search would re-encode it.
const useOAuthQuery = () => useRouter().history.location;

const SignIn = () => {
  const { pathname, search } = useOAuthQuery();

  return <Navigate to="/login" search={{ next: `${pathname}${search}` }} />;
};

const useWorkspaceOptions = (signedIn: boolean) => {
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: getCurrentUser,
    enabled: signedIn,
  });
  const organizations = me.data?.organizations ?? [];
  const workspaceLists = useQueries({
    queries: organizations.map((organization) => ({
      queryKey: queryKeys.workspaces(organization.id),
      queryFn: () => listWorkspaces(organization.id),
    })),
  });
  const options: Option<string>[] = organizations.flatMap(
    (organization, index) =>
      (workspaceLists[index]?.data?.data ?? []).map((workspace) => ({
        value: workspace.id,
        label: workspace.name,
        group: organizationLabel(organization, organizations),
        groupKey: organization.id,
        disabled: organization.status !== "active",
      })),
  );

  const remembered = useWorkspaceSelection((state) => state.workspaceId);
  const [chosen, setChosen] = useState<string>();
  const workspaceId =
    chosen ??
    options.find((option) => option.value === remembered && !option.disabled)
      ?.value ??
    options.find((option) => !option.disabled)?.value;

  return {
    me,
    options,
    workspaceId,
    setChosen,
    isPending: me.isPending || workspaceLists.some((list) => list.isPending),
    isError: me.isError || workspaceLists.some((list) => list.isError),
  };
};

// The API sends a signed-out user here; after sign-in the authorization starts again.
export const OAuthLoginPage = () => {
  const session = authClient.useSession();
  const { search } = useOAuthQuery();

  useEffect(() => {
    if (session.data)
      window.location.replace(
        authorizeUrl(search, import.meta.env.VITE_API_URL ?? location.origin),
      );
  }, [session.data, search]);

  if (session.isPending || session.data) return <Loading />;

  return <SignIn />;
};

interface OAuthClient {
  client_name?: string;
  client_uri?: string;
}

interface OAuthRedirect {
  url?: string;
  redirect_uri?: string;
}

const respond = async (query: string, accept: boolean) => {
  const { data, error } = await authClient.$fetch<OAuthRedirect>(
    "/oauth2/consent",
    {
      method: "POST",
      body: { accept, oauth_query: query.slice(1) },
    },
  );
  const target = data?.url ?? data?.redirect_uri;
  if (error || !target)
    throw new Error(error?.message ?? "The authorization could not finish.");

  window.location.assign(target);
};

export const OAuthConsentPage = () => {
  const session = authClient.useSession();
  const query = useOAuthQuery().search;
  const search = new URLSearchParams(query);
  const clientId = search.get("client_id") ?? "";
  const scopes = (search.get("scope") ?? "").split(" ").filter(Boolean);
  const signedIn = Boolean(session.data);

  const client = useQuery({
    queryKey: ["oauth-client", clientId],
    queryFn: async () => {
      const { data } = await authClient.$fetch<OAuthClient>(
        "/oauth2/public-client",
        { query: { client_id: clientId } },
      );

      return data ?? {};
    },
    enabled: signedIn && clientId !== "",
    retry: false,
  });
  const {
    me,
    options,
    workspaceId,
    setChosen,
    isPending: loadingWorkspaces,
  } = useWorkspaceOptions(signedIn);

  const allow = useMutation({
    mutationFn: async (selected: string) => {
      await selectOAuthWorkspace(selected);
      await respond(query, true);
    },
  });
  const deny = useMutation({ mutationFn: () => respond(query, false) });

  if (session.isPending) return <Loading />;
  if (!session.data) return <SignIn />;
  if (loadingWorkspaces) return <Loading />;

  const name = client.data?.client_name ?? "An application";
  const failure = allow.error ?? deny.error ?? me.error;
  const pending = allow.isPending || deny.isPending;

  return (
    <AuthCard>
      <div className="space-y-6 p-6 md:p-8">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Connect {name} to Gradiated</h1>
          <p className="text-sm text-muted-foreground">
            Signed in as {session.data.user.email}.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Workspace</p>
          {workspaceId ? (
            <OptionSelect
              label="Workspace"
              value={workspaceId}
              options={options}
              onValueChange={setChosen}
              disabled={pending}
              className="w-full"
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              You have no workspace this application can use.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {name} can act only in this workspace.
          </p>
        </div>

        <ul className="space-y-2 text-sm">
          {scopes.map((scope) => (
            <li key={scope} className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0" />
              {OAUTH_SCOPE_DESCRIPTIONS[scope] ?? scope}
            </li>
          ))}
        </ul>

        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(failure, "The authorization could not finish.")}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => deny.mutate()}
          >
            Deny
          </Button>
          <Button
            disabled={pending || !workspaceId}
            onClick={() => workspaceId && allow.mutate(workspaceId)}
          >
            {allow.isPending ? <LoaderCircle className="animate-spin" /> : null}
            Allow
          </Button>
        </div>
      </div>
    </AuthCard>
  );
};

/* grad login's page: the onboarding stage, as the sign-in before it. */
const DeviceStage = ({ children }: { children: ReactNode }) => (
  <Stage stickers>
    <Card className="stage-card w-full max-w-sm overflow-hidden p-0">
      <CardContent className="p-0">{children}</CardContent>
    </Card>
  </Stage>
);

const DeviceLoading = () => (
  <DeviceStage>
    <div className="grid place-items-center p-10">
      <LoaderCircle
        aria-label="Loading"
        className="size-5 animate-spin text-muted-foreground"
      />
    </div>
  </DeviceStage>
);

export const OAuthDevicePage = () => {
  const session = authClient.useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = useOAuthQuery().search;
  const initialCode = formatDeviceUserCode(
    new URLSearchParams(query).get("user_code") ?? "",
  );
  const signedIn = Boolean(session.data);

  const [codeInput, setCodeInput] = useState(initialCode);
  const [submittedCode, setSubmittedCode] = useState(
    normalizeDeviceUserCode(initialCode) ? initialCode : "",
  );
  const [redirectingToQuickstart, setRedirectingToQuickstart] = useState(false);
  const [decision, setDecision] = useState<{
    status: "approved" | "denied";
    clientName: string;
    destination: "/quickstart" | "/training/runs" | "/";
  } | null>(null);
  const autoApprovedCode = useRef<string | null>(null);
  const selectOrganization = useWorkspaceSelection(
    (state) => state.selectOrganization,
  );
  const selectWorkspace = useWorkspaceSelection(
    (state) => state.selectWorkspace,
  );

  const normalizedSubmittedCode = normalizeDeviceUserCode(submittedCode);
  const device = useQuery({
    queryKey: ["oauth-device", normalizedSubmittedCode],
    queryFn: () => getOAuthDevice(submittedCode),
    enabled: signedIn && submittedCode !== "" && decision === null,
    retry: false,
  });

  const {
    me,
    options,
    workspaceId,
    setChosen,
    isPending: loadingWorkspaces,
    isError: workspaceLoadError,
  } = useWorkspaceOptions(signedIn && Boolean(device.data));

  const allow = useMutation({
    mutationFn: (selected: string) =>
      decideOAuthDevice({
        user_code: submittedCode,
        accept: true,
        workspace_id: selected,
      }),
    onSuccess: (response, selected) => {
      const selectedOption = options.find(
        (option) => option.value === selected,
      );
      const approvedOrganizationId = selectedOption?.groupKey;

      if (approvedOrganizationId) {
        selectOrganization(approvedOrganizationId);
        selectWorkspace(selected);

        if (device.data?.client_id === GRAD_CLI_CLIENT_ID) {
          const recordedAt = new Date().toISOString();
          queryClient.setQueryData<CurrentUser>(
            queryKeys.me,
            (current) =>
              current && {
                ...current,
                organizations: current.organizations.map((org) =>
                  org.id === approvedOrganizationId
                    ? {
                        ...org,
                        completed_actions: {
                          cli_login: recordedAt,
                          ...org.completed_actions,
                        },
                      }
                    : org,
                ),
              },
          );
          void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        }
      }

      const approvedOrganization = me.data?.organizations.find(
        (organization) => organization.id === approvedOrganizationId,
      );
      const destination = oauthPostAuthDestination(
        device.data?.scopes ?? [],
        TRAINING_AVAILABLE,
        approvedOrganization
          ? isQuickstartCompleted(approvedOrganization.completed_actions)
          : true,
      );

      if (destination === "/quickstart") {
        setRedirectingToQuickstart(true);
        void navigate({ to: "/quickstart", replace: true });
        return;
      }

      setDecision({
        status: response.status,
        clientName: device.data?.client_name ?? "The application",
        destination,
      });
    },
  });

  const deny = useMutation({
    mutationFn: () =>
      decideOAuthDevice({
        user_code: submittedCode,
        accept: false,
      }),
    onSuccess: (response) => {
      setDecision({
        status: response.status,
        clientName: device.data?.client_name ?? "The application",
        destination: oauthPostAuthDestination(
          device.data?.scopes ?? [],
          TRAINING_AVAILABLE,
        ),
      });
    },
  });

  const usableOptions = options.filter((option) => !option.disabled);
  const autoApproveWorkspaceId =
    device.data?.client_id === GRAD_CLI_CLIENT_ID &&
    !loadingWorkspaces &&
    !workspaceLoadError &&
    decision === null &&
    usableOptions.length === 1
      ? usableOptions[0]?.value
      : undefined;

  useEffect(() => {
    if (!autoApproveWorkspaceId || !normalizedSubmittedCode) return;
    if (autoApprovedCode.current === normalizedSubmittedCode) return;

    autoApprovedCode.current = normalizedSubmittedCode;
    allow.mutate(autoApproveWorkspaceId);
  }, [allow, autoApproveWorkspaceId, normalizedSubmittedCode]);

  if (session.isPending) return <DeviceLoading />;
  if (!session.data) return <SignIn />;
  if (redirectingToQuickstart) return <DeviceLoading />;

  if (decision) {
    const approved = decision.status === "approved";

    return (
      <Stage home={false} footer={false}>
        <div className="welcome" data-entered>
          <Mascot pose={approved ? "terminal" : "org"} />
          <h1 className="welcome-title">
            {approved
              ? `${decision.clientName} is connected`
              : "Authorization denied"}
          </h1>
          <p className="welcome-lede">
            {approved
              ? "Head back to your terminal. This tab can close."
              : `${decision.clientName} was not granted access. Run grad login to try again.`}
          </p>
          <div className="welcome-actions">
            <Link className="stage-link" to={decision.destination}>
              Go to console
              <PixelArrow />
            </Link>
          </div>
        </div>
      </Stage>
    );
  }

  if (submittedCode !== "" && device.isPending) return <DeviceLoading />;

  const handleSubmitCode = (event: FormEvent) => {
    event.preventDefault();
    const formatted = formatDeviceUserCode(codeInput);
    if (!normalizeDeviceUserCode(formatted)) return;
    setCodeInput(formatted);
    setSubmittedCode(formatted);
  };

  if (!device.data) {
    return (
      <DeviceStage>
        <form onSubmit={handleSubmitCode} className="space-y-6 p-6 md:p-8">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold">
              Connect a device to Gradiated
            </h1>
            <p className="text-sm text-muted-foreground">
              Signed in as {session.data.user.email}. Enter the code shown in
              your terminal.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="device-user-code">Device code</Label>
            <Input
              id="device-user-code"
              value={codeInput}
              onChange={(event) =>
                setCodeInput(formatDeviceUserCode(event.target.value))
              }
              placeholder="XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono text-base tracking-widest uppercase"
            />
          </div>

          {device.error ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(
                device.error,
                "That code is invalid or has expired. Check the code in your terminal and try again.",
              )}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={normalizeDeviceUserCode(codeInput).length < 8}
            >
              Continue
            </Button>
          </div>
        </form>
      </DeviceStage>
    );
  }

  if (loadingWorkspaces || (autoApproveWorkspaceId && !allow.isError))
    return <DeviceLoading />;

  const name = device.data.client_name;
  const failure = allow.error ?? deny.error ?? me.error;
  const pending = allow.isPending || deny.isPending;

  return (
    <DeviceStage>
      <div className="space-y-6 p-6 md:p-8">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Connect {name} to Gradiated</h1>
          <p className="text-sm text-muted-foreground">
            Signed in as {session.data.user.email}. Confirm code{" "}
            <span className="font-mono font-medium whitespace-nowrap text-foreground">
              {formatDeviceUserCode(submittedCode)}
            </span>{" "}
            matches your terminal.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Workspace</p>
          {workspaceId ? (
            <OptionSelect
              label="Workspace"
              value={workspaceId}
              options={options}
              onValueChange={setChosen}
              disabled={pending}
              className="w-full"
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              You have no workspace this application can use.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {name} can act only in this workspace.
          </p>
        </div>

        <ul className="space-y-2 text-sm">
          {device.data.scopes.map((scope) => (
            <li key={scope} className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0" />
              {OAUTH_SCOPE_DESCRIPTIONS[scope] ?? scope}
            </li>
          ))}
        </ul>

        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(failure, "The authorization could not finish.")}
          </p>
        ) : null}

        {/* Two choices, half the card each. A code that doesn't match the
            terminal is a Cancel; another code comes from its own link. */}
        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => deny.mutate()}
          >
            Cancel
          </Button>
          <Button
            disabled={pending || !workspaceId}
            onClick={() => workspaceId && allow.mutate(workspaceId)}
          >
            {allow.isPending ? <LoaderCircle className="animate-spin" /> : null}
            Allow
          </Button>
        </div>
      </div>
    </DeviceStage>
  );
};

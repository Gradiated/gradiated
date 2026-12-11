import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  requestCyberAccess,
  updateOrganization,
  type CurrentUser,
} from "@/api/queries";
import type { components } from "@/api/schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useProductContext } from "@/hooks/use-product-context";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { canManageOrganization } from "@/lib/roles";
import { NameSetting } from "./name-setting";
import { ReadOnlyNotice, SettingsHeader } from "./settings-layout";
import { SlugSetting } from "./slug-setting";

export const OrganizationSettingsPage = () => {
  const { user, organizationId, selectedOrganization } = useProductContext();
  const search = useSearch({ from: "/settings/organization" });
  const client = useQueryClient();
  const canEdit = canManageOrganization(selectedOrganization);

  const save = async (patch: components["schemas"]["UpdateOrganization"]) => {
    const updated = await updateOrganization(organizationId, patch);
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
  };

  return (
    <>
      <SettingsHeader
        title="Organization"
        description="Manage the name and slug shared by every workspace in this organization."
      />
      <ReadOnlyNotice
        organization={selectedOrganization}
        subject="the name, slug and joining settings"
      />
      {selectedOrganization ? (
        <div className="space-y-4">
          <NameSetting
            key={`${selectedOrganization.id}:${selectedOrganization.name}`}
            label="Organization name"
            savedName={selectedOrganization.name}
            canEdit={canEdit}
            onSave={(name) => save({ name })}
            successMessage="Organization renamed."
          />
          <SlugSetting
            key={`${selectedOrganization.id}:${selectedOrganization.slug}`}
            savedSlug={selectedOrganization.slug}
            canEdit={canEdit}
            onSave={(slug) => save({ slug })}
          />
          <AutoJoinSetting
            organizationName={selectedOrganization.name}
            domain={
              selectedOrganization.auto_join_domain ??
              user?.company_email_domain ??
              null
            }
            enabled={selectedOrganization.auto_join_domain !== null}
            canEdit={canEdit}
            onSave={(domain) => save({ auto_join_domain: domain })}
          />
          <CyberAccessSetting
            key={`${selectedOrganization.id}:${selectedOrganization.cyber_access}:${selectedOrganization.status}`}
            organizationId={selectedOrganization.id}
            organizationName={selectedOrganization.name}
            active={selectedOrganization.status === "active"}
            approved={selectedOrganization.cyber_access}
            requestedModelId={search.requestCyberAccess}
          />
        </div>
      ) : (
        <p role="status">Loading organization settings…</p>
      )}
    </>
  );
};

const AutoJoinSetting = ({
  organizationName,
  domain,
  enabled,
  canEdit,
  onSave,
}: {
  organizationName: string;
  domain: string | null;
  enabled: boolean;
  canEdit: boolean;
  onSave: (domain: string | null) => Promise<void>;
}) => {
  const id = useId();
  const save = useMutation({
    mutationFn: onSave,
    onSuccess: (_, saved) =>
      toast.success(
        saved
          ? "Automatic joining turned on."
          : "Automatic joining turned off.",
      ),
    onError: (error) => toast.error(error.message),
  });

  if (!domain) return null;

  return (
    <div className="flex max-w-xl items-center gap-6 rounded-xl border bg-card p-6">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="text-sm font-medium">
          Anyone with an{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            @{domain}
          </code>{" "}
          email can join
        </label>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">
          Let teammates join {organizationName} without an invite when they sign
          in with a verified company email.
        </p>
      </div>
      <Switch
        id={id}
        checked={save.isPending ? save.variables !== null : enabled}
        onCheckedChange={(checked) => save.mutate(checked ? domain : null)}
        disabled={!canEdit || save.isPending}
      />
    </div>
  );
};

const CyberAccessSetting = ({
  organizationId,
  organizationName,
  active,
  approved,
  requestedModelId,
}: {
  organizationId: string;
  organizationName: string;
  active: boolean;
  approved: boolean;
  requestedModelId?: string | undefined;
}) => {
  const navigate = useNavigate({ from: "/settings/organization" });
  const mountedRef = useRef(true);
  const requestedModelIdRef = useRef(requestedModelId);
  requestedModelIdRef.current = requestedModelId;
  const [modelId, setModelId] = useState(requestedModelId);
  const [open, setOpen] = useState(
    Boolean(requestedModelId) && active && !approved,
  );
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setModelId(requestedModelId);
    if (requestedModelId && active && !approved) setOpen(true);
  }, [requestedModelId, active, approved]);

  const submit = useMutation({
    mutationFn: (submittedModelId?: string) =>
      requestCyberAccess(
        organizationId,
        submittedModelId ? { model_id: submittedModelId } : {},
      ),
    onSuccess: (_data, submittedModelId) => {
      setRequested(true);
      setOpen(false);
      setModelId(undefined);
      if (
        mountedRef.current &&
        submittedModelId &&
        requestedModelIdRef.current === submittedModelId &&
        window.location.pathname === "/settings/organization" &&
        new URLSearchParams(window.location.search).get(
          "requestCyberAccess",
        ) === submittedModelId
      ) {
        void navigate({
          to: "/settings/organization",
          search: {},
          replace: true,
        });
      }
      toast.success(
        "Cyber access request submitted. Our team will review it shortly.",
      );
    },
    onError: (error) =>
      toast.error(
        errorMessage(error, "Could not submit your cyber access request."),
      ),
  });

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setModelId(undefined);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit.mutate(modelId);
  };

  return (
    <div className="flex max-w-xl items-center justify-between gap-6 rounded-xl border bg-card p-6">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">Cyber model access</h3>
          <Badge variant={approved ? "default" : "outline"}>
            {approved ? "Approved" : "Approval required"}
          </Badge>
        </div>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">
          {approved
            ? `${organizationName} is approved to call cyber models.`
            : !active
              ? "Only active organizations can request cyber model access."
              : "Cyber models require manual approval before your organization's API keys can call them."}
        </p>
      </div>
      {!approved ? (
        <Button
          variant="outline"
          size="sm"
          disabled={!active || requested}
          onClick={() => setOpen(true)}
        >
          {requested ? "Requested" : "Request access"}
        </Button>
      ) : null}

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Request cyber model access</DialogTitle>
              <DialogDescription>
                Request manual approval for {organizationName} to call cyber
                models. Our team will be notified and will review your
                organization&apos;s access.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submit.isPending}>
                {submit.isPending ? "Submitting…" : "Submit request"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

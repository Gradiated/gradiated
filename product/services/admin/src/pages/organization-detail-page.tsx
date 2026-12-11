import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  getStaffOrganization,
  listMembers,
  startImpersonation,
  updateStaffOrganization,
  type CurrentUser,
} from "@/api/queries";
import { AdminShell, LoadFailed } from "@/components/admin-shell";
import { InviteMembersDialog } from "@/components/invite-members-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { consoleDestinationUrl } from "@/config";
import { errorMessage } from "@/lib/errors";

export const OrganizationDetailPage = () => {
  const { organizationId } = useParams({
    from: "/organizations/$organizationId",
  });
  const [inviteOpen, setInviteOpen] = useState(false);

  return (
    <AdminShell
      title="Organization"
      back={
        <Button variant="link" size="sm" asChild className="mb-5 px-0">
          <Link to="/">
            <ArrowLeft aria-hidden="true" />
            All organizations
          </Link>
        </Button>
      }
    >
      {(user) => (
        <OrganizationDetailContent
          organizationId={organizationId}
          user={user}
          inviteOpen={inviteOpen}
          onInviteOpenChange={setInviteOpen}
        />
      )}
    </AdminShell>
  );
};

const OrganizationDetailContent = ({
  organizationId,
  user,
  inviteOpen,
  onInviteOpenChange,
}: {
  organizationId: string;
  user: CurrentUser;
  inviteOpen: boolean;
  onInviteOpenChange: (open: boolean) => void;
}) => {
  const queryClient = useQueryClient();
  const details = useQuery({
    queryKey: ["staff-organization", organizationId],
    queryFn: () => getStaffOrganization(organizationId),
  });
  const organization = details.data;

  const members = useQuery({
    queryKey: ["members", organizationId],
    queryFn: () => listMembers(organizationId),
    enabled: Boolean(organization),
  });

  const impersonate = useMutation({
    mutationFn: startImpersonation,
    onSuccess: () => {
      window.location.assign(
        consoleDestinationUrl("/api-keys?identity=switched"),
      );
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not impersonate this user.")),
  });

  const updateFlags = useMutation({
    mutationFn: (cyberAccess: boolean) =>
      updateStaffOrganization(organizationId, { cyber_access: cyberAccess }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["staff-organization", organizationId], updated);
      void queryClient.invalidateQueries({
        queryKey: ["staff-organizations"],
      });
      toast.success(
        updated.cyber_access
          ? "Cyber model access enabled."
          : "Cyber model access disabled.",
      );
    },
    onError: (error) =>
      toast.error(
        errorMessage(error, "Could not update organization access flags."),
      ),
  });

  if (details.isPending) {
    return <p role="status">Loading organization…</p>;
  }

  if (details.isError) {
    return (
      <LoadFailed
        subject="organization"
        retrying={details.isFetching}
        onRetry={() => void details.refetch()}
      />
    );
  }

  if (!organization) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold tracking-tight">
            {organization.name}
          </h2>
          <Badge variant="outline" className="capitalize">
            {organization.status}
          </Badge>
        </div>
        {organization.status === "active" ? (
          <Button onClick={() => onInviteOpenChange(true)}>
            Invite people
          </Button>
        ) : null}
      </div>

      <section className="rounded-lg border bg-card">
        <div className="border-b p-5">
          <h3 className="font-medium">Model access</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Control approval-gated models available to this organization.
          </p>
        </div>
        <div className="flex items-center justify-between gap-4 p-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Label htmlFor="cyber-access-switch" className="font-medium">
                Cyber access
              </Label>
              <Badge
                variant={organization.cyber_access ? "default" : "outline"}
              >
                {organization.cyber_access ? "Approved" : "Not approved"}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Allow this organization&apos;s API keys to call approval-gated
              cyber models. Gateway caches pick up changes within the record
              cache TTL.
            </p>
          </div>
          <Switch
            id="cyber-access-switch"
            checked={organization.cyber_access}
            disabled={updateFlags.isPending}
            onCheckedChange={(checked) => updateFlags.mutate(checked)}
          />
        </div>
      </section>

      <section className="rounded-lg border bg-card">
        <div className="border-b p-5">
          <h3 className="font-medium">Users</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Impersonation opens the console with that user&apos;s permissions
            for up to 15 minutes.
          </p>
        </div>
        {members.isError ? (
          <LoadFailed
            subject="users"
            retrying={members.isFetching}
            onRetry={() => void members.refetch()}
          />
        ) : members.isPending ? (
          <p role="status" className="p-5 text-sm">
            Loading users…
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.data?.data.map((member) => (
                <TableRow key={member.user_id}>
                  <TableCell className="pl-5">{member.email}</TableCell>
                  <TableCell>
                    {member.role === "admin" ? "Admin" : "Member"}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={
                        impersonate.isPending || member.user_id === user.id
                      }
                      aria-label={`Impersonate ${member.email}`}
                      onClick={() => impersonate.mutate(member.user_id)}
                    >
                      Impersonate
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {members.data?.data.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">
            No users have joined yet. Invite people to give them access.
          </p>
        ) : null}
      </section>

      <InviteMembersDialog
        open={inviteOpen}
        onOpenChange={onInviteOpenChange}
        organizationId={organizationId}
        organizationName={organization.name}
      />
    </div>
  );
};

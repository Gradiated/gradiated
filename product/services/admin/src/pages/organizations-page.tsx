import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  createStaffOrganization,
  listStaffOrganizations,
  type CurrentUser,
} from "@/api/queries";
import { AdminShell } from "@/components/admin-shell";
import { CreateOrganizationDialog } from "@/components/create-organization-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const OrganizationsPage = () => {
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <AdminShell
      title="Admin portal"
      actions={
        <Button onClick={() => setCreateOpen(true)}>
          <Plus />
          Create organization
        </Button>
      }
    >
      {(user) => (
        <OrganizationsContent
          user={user}
          createOpen={createOpen}
          onCreateOpenChange={setCreateOpen}
        />
      )}
    </AdminShell>
  );
};

const OrganizationsContent = ({
  user,
  createOpen,
  onCreateOpenChange,
}: {
  user: CurrentUser;
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
}) => {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const nextQuery = search.trim();
    if (nextQuery === query) return;

    const timer = setTimeout(() => {
      setQuery(nextQuery);
      setOffset(0);
    }, 300);

    return () => clearTimeout(timer);
  }, [search, query]);

  const results = useQuery({
    queryKey: ["staff-organizations", query, offset],
    queryFn: () => listStaffOrganizations(query, offset),
    enabled: user.is_staff && user.email_verified,
  });

  const organizations = results.data?.data ?? [];

  return (
    <>
      <section className="rounded-lg border bg-card">
        <div className="border-b px-5 py-4">
          <h2 className="font-medium">All organizations</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Workspace settings and invitations are saved before anyone signs up.
          </p>
        </div>
        <div className="border-b px-5 py-4">
          <Input
            type="search"
            aria-label="Search organizations"
            placeholder="Search organizations…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {results.isError ? (
          <div className="p-4 text-sm">
            Could not load organizations.{" "}
            <Button variant="link" onClick={() => void results.refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Organization</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Cyber access</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.isPending ? (
                <TableRow>
                  <TableCell colSpan={3} role="status" className="pl-5">
                    Loading organizations…
                  </TableCell>
                </TableRow>
              ) : organizations.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="p-4 pl-5">
                    {query
                      ? "No organizations match your search."
                      : "No organizations found."}
                  </TableCell>
                </TableRow>
              ) : (
                organizations.map((organization) => (
                  <TableRow key={organization.id}>
                    <TableCell className="py-2 pl-5">
                      <Link
                        to="/organizations/$organizationId"
                        params={{ organizationId: organization.id }}
                        className="font-medium hover:underline"
                      >
                        {organization.name}
                      </Link>
                    </TableCell>
                    <TableCell className="py-2 capitalize">
                      {organization.status}
                    </TableCell>
                    <TableCell className="py-2">
                      {organization.cyber_access ? (
                        <Badge variant="default">Approved</Badge>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        )}
        <div className="flex items-center justify-between border-t px-5 py-3 text-sm">
          <span>Page {Math.floor(offset / 20) + 1}</span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={offset === 0 || results.isFetching}
              onClick={() => setOffset(Math.max(0, offset - 20))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!results.data?.has_more || results.isFetching}
              onClick={() => setOffset(offset + 20)}
            >
              Next
            </Button>
          </div>
        </div>
      </section>

      <CreateOrganizationDialog
        open={createOpen}
        onOpenChange={onCreateOpenChange}
        onSubmit={async (organization) => {
          const created = await createStaffOrganization(organization);
          toast.success(`Created ${created.name}.`);
          await results.refetch();
        }}
      />
    </>
  );
};

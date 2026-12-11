import { useMutation } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { createInvitations, type OrganizationRole } from "@/api/queries";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { parseEmails } from "@/lib/emails";
import { errorMessage } from "@/lib/errors";
import { ROLE_OPTIONS } from "@/lib/roles";

const MAX_INVITATIONS = 20;

export const InviteMembersDialog = ({
  open,
  onOpenChange,
  organizationId,
  organizationName,
  staffUserId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string;
  organizationName: string;
  staffUserId: string;
}) => {
  const emailsId = useId();
  const [value, setValue] = useState("");
  const [role, setRole] = useState<OrganizationRole>("admin");
  const { emails, invalid } = parseEmails(value);
  const problem = invalid.length
    ? `Check ${invalid.join(", ")}.`
    : emails.length > MAX_INVITATIONS
      ? `Invite up to ${MAX_INVITATIONS} people at a time.`
      : null;

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setValue("");
      setRole("admin");
      send.reset();
    }

    onOpenChange(nextOpen);
  };

  const send = useMutation({
    mutationFn: () =>
      createInvitations(organizationId, { emails, role }, staffUserId),
    onSuccess: () => {
      toast.success(
        emails.length === 1
          ? `Invitation sent to ${emails[0]}.`
          : `${emails.length} invitations sent.`,
      );
      handleOpenChange(false);
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (emails.length && !problem && !send.isPending) send.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Invite members</DialogTitle>
            <DialogDescription>
              They&apos;ll get an email invitation to join {organizationName}.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={Boolean(problem)}>
            <FieldLabel htmlFor={emailsId}>Email addresses</FieldLabel>
            <Textarea
              id={emailsId}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="morgan@acme.com, casey@acme.com"
              autoFocus
              autoComplete="off"
              data-1p-ignore="true"
              aria-invalid={Boolean(problem)}
              className="min-h-24"
            />
            {problem ? (
              <FieldError>{problem}</FieldError>
            ) : (
              <FieldDescription>
                Separate addresses with commas, spaces or new lines.
              </FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel>Role</FieldLabel>
            <Select
              value={role}
              onValueChange={(nextRole) =>
                setRole(nextRole as OrganizationRole)
              }
            >
              <SelectTrigger aria-label="Role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              Admins can invite people, manage members and billing.
            </FieldDescription>
          </Field>
          {send.error ? (
            <FieldError>
              {errorMessage(send.error, "The invitations could not be sent.")}
            </FieldError>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!emails.length || Boolean(problem) || send.isPending}
            >
              {send.isPending ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : null}
              {emails.length > 1
                ? `Send ${emails.length} invitations`
                : "Send invitation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

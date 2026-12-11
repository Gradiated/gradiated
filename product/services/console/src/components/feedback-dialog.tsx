import NiceModal, {
  useModal,
  type NiceModalHocProps,
} from "@ebay/nice-modal-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type FC } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { LoaderCircle } from "@/components/pixel-icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import {
  FEEDBACK_EMAIL,
  feedbackMailto,
  MAX_FEEDBACK_LENGTH,
  sendFeedback,
} from "@/lib/feedback";

interface FeedbackDialogProps {
  user: { name: string; email: string };
}

export const FeedbackDialog: FC<FeedbackDialogProps & NiceModalHocProps> =
  NiceModal.create<FeedbackDialogProps>(({ user }) => {
    const modal = useModal();
    const inputId = useId();
    const form = useForm({
      resolver: zodResolver(
        z.object({
          message: z
            .string()
            .trim()
            .min(1, "Enter your feedback.")
            .max(MAX_FEEDBACK_LENGTH),
        }),
      ),
      defaultValues: { message: "" },
    });

    const sending = form.formState.isSubmitting;

    const close = () => {
      if (sending) return;

      modal.resolve();
      void modal.hide();
    };

    const send = async ({ message }: { message: string }) => {
      try {
        await sendFeedback(message, user);
      } catch (error) {
        console.error("feedback_failed", errorMessage(error, "unknown"));
        form.setError("root", { message: "Your feedback was not sent." });
        return;
      }

      toast.success("Thanks. Your feedback was sent.");
      close();
    };

    return (
      <Dialog
        open={modal.visible}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent onCloseAutoFocus={() => modal.remove()}>
          <form className="space-y-5" onSubmit={form.handleSubmit(send)}>
            <DialogHeader>
              <DialogTitle>Feedback</DialogTitle>
              <DialogDescription>
                Tell us what works, what doesn't, or what you're missing.
              </DialogDescription>
            </DialogHeader>
            <Field data-invalid={Boolean(form.formState.errors.message)}>
              <FieldLabel htmlFor={inputId}>Your feedback</FieldLabel>
              <Textarea
                id={inputId}
                autoFocus
                className="max-h-64 min-h-32"
                maxLength={MAX_FEEDBACK_LENGTH}
                {...form.register("message")}
              />
              {form.formState.errors.message ? (
                <FieldError errors={[form.formState.errors.message]} />
              ) : null}
            </Field>
            {form.formState.errors.root?.message ? (
              <FieldError>
                {form.formState.errors.root.message} Try again, or email{" "}
                <a
                  className="underline"
                  href={feedbackMailto(form.watch("message").trim())}
                >
                  {FEEDBACK_EMAIL}
                </a>
                .
              </FieldError>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={sending}
                onClick={close}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={sending}>
                {sending ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : null}
                Send feedback
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    );
  });

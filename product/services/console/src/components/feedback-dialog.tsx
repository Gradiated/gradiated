import NiceModal, {
  useModal,
  type NiceModalHocProps,
} from "@ebay/nice-modal-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type FC, type FormEvent } from "react";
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
  FEEDBACK_UNCONFIRMED,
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

    const hide = () => {
      modal.resolve();
      void modal.hide();
    };

    // A send is bounded by a timeout, so the dialog stays until it settles.
    const close = () => {
      if (sending) return;

      form.reset();
      hide();
    };

    const send = async (message: string) => {
      try {
        await sendFeedback(message, user);
      } catch (error) {
        const reason = errorMessage(error, "unknown");
        console.error("feedback_failed", reason);
        form.setError("root", {
          message:
            reason === FEEDBACK_UNCONFIRMED
              ? "We could not confirm your feedback was sent. It may still arrive. To be sure, email"
              : "Your feedback was not sent. Try again, or email",
        });
        return false;
      }

      return true;
    };

    // The form is cleared only after the submit has settled, so a reused
    // instance does not start out marked as submitted.
    const submit = async (event: FormEvent) => {
      let sent = false;

      await form.handleSubmit(async ({ message }) => {
        sent = await send(message);
      })(event);
      if (!sent) return;

      toast.success("Thanks. Your feedback was sent.");
      form.reset();
      hide();
    };

    return (
      <Dialog
        open={modal.visible}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent
          className="max-h-[calc(100svh-2rem)] overflow-y-auto"
          onCloseAutoFocus={() => modal.remove()}
        >
          <form className="space-y-5" onSubmit={(event) => void submit(event)}>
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
                className="ph-no-capture max-h-64 min-h-32"
                maxLength={MAX_FEEDBACK_LENGTH}
                readOnly={sending}
                {...form.register("message")}
              />
              {form.formState.errors.message ? (
                <FieldError errors={[form.formState.errors.message]} />
              ) : null}
            </Field>
            {form.formState.errors.root?.message ? (
              <FieldError>
                {form.formState.errors.root.message}{" "}
                <a
                  className="underline"
                  href={`mailto:${FEEDBACK_EMAIL}`}
                  onClick={(event) => {
                    event.preventDefault();
                    window.location.assign(
                      feedbackMailto(form.getValues("message").trim()),
                    );
                  }}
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

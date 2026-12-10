import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactElement } from "react";

import {
  getCurrentUser,
  requestCyberAccess,
  type CurrentUser,
} from "../../api/queries";

export type CyberAccessModelTarget = {
  id: string;
  name: string;
};

export const CyberAccessRequestDialog = ({
  model,
  onClose,
}: {
  model: CyberAccessModelTarget | null;
  onClose: () => void;
}): ReactElement | null => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const instanceRef = useRef(0);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [email, setEmail] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [useCase, setUseCase] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (model && !dialog.open) dialog.showModal();
    if (!model && dialog.open) dialog.close();
  }, [model]);

  useEffect(() => {
    instanceRef.current += 1;
    if (!model) return;

    let cancelled = false;
    setSubmitting(false);
    setSubmitted(false);
    setError(null);
    setUseCase("");

    void getCurrentUser()
      .then((current) => {
        if (cancelled) return;
        setUser(current);
        setEmail(current.email);
        setOrganizationId(current.organizations[0]?.id ?? "");
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
      });

    return () => {
      cancelled = true;
    };
  }, [model]);

  if (!model) return null;

  const selectedOrg = user?.organizations.find(
    (org) => org.id === organizationId,
  );

  const handleClose = (): void => {
    instanceRef.current += 1;
    setSubmitting(false);
    dialogRef.current?.close();
    onClose();
  };

  const handleSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    const requestInstance = instanceRef.current;
    setError(null);
    setSubmitting(true);

    try {
      await requestCyberAccess({
        model_id: model.id,
        ...(selectedOrg ? { organization_id: selectedOrg.id } : {}),
        ...(!selectedOrg && organizationName.trim()
          ? { organization_name: organizationName.trim() }
          : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        use_case: useCase.trim(),
      });
      if (instanceRef.current !== requestInstance) return;
      setSubmitted(true);
    } catch (submitError) {
      if (instanceRef.current !== requestInstance) return;
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Could not submit your request. Please try again.",
      );
    } finally {
      if (instanceRef.current === requestInstance) setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="cyber-access-title"
      className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/45"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="m-0 font-site-mono text-[10px] font-medium uppercase tracking-[0.07em] text-muted">
            Approval required
          </p>
          <h2
            id="cyber-access-title"
            className="mt-1 mb-0 font-libre text-[20px] font-semibold text-ink"
          >
            Request access to {model.name}
          </h2>
        </div>
        <button
          aria-label="Close request access dialog"
          className="cursor-pointer rounded-md border border-line bg-transparent px-2.5 py-1 font-site-mono text-[10px] uppercase tracking-[0.06em] text-muted hover:border-ink hover:text-ink"
          onClick={handleClose}
          type="button"
        >
          Close
        </button>
      </div>

      {submitted ? (
        <div className="mt-5 space-y-4">
          <p className="m-0 font-libre text-[14px] leading-relaxed text-ink">
            Your request for <strong>{model.name}</strong> has been received.
            Our team reviews cyber model requests manually and will follow up by
            email.
          </p>
          <div className="flex justify-end">
            <button
              className="cursor-pointer rounded-md border border-ink bg-ink px-4 py-2 font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-paper hover:bg-transparent hover:text-ink"
              onClick={handleClose}
              type="button"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <p className="m-0 font-libre text-[14px] leading-relaxed text-muted">
            Cyber models require manual approval before your organization can
            call them. Tell us a bit about your use case and we will review your
            request.
          </p>

          {selectedOrg?.cyber_access ? (
            <p className="m-0 rounded-lg border border-line bg-[color-mix(in_srgb,var(--soft)_60%,transparent)] px-3.5 py-2.5 font-libre text-[13px] text-ink">
              <strong>{selectedOrg.name}</strong> already has cyber model
              access.
            </p>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="cyber-request-email"
              className="block font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-muted"
            >
              Work email
            </label>
            <input
              id="cyber-request-email"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              className="w-full rounded-md border border-line bg-transparent px-3 py-2 font-libre text-[14px] text-ink outline-none focus:border-ink"
            />
          </div>

          {user && user.organizations.length > 0 ? (
            <div className="space-y-1.5">
              <label
                htmlFor="cyber-request-org"
                className="block font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-muted"
              >
                Organization
              </label>
              <select
                id="cyber-request-org"
                value={organizationId}
                onChange={(event) => setOrganizationId(event.target.value)}
                className="w-full rounded-md border border-line bg-paper px-3 py-2 font-libre text-[14px] text-ink outline-none focus:border-ink"
              >
                {user.organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label
                htmlFor="cyber-request-org-name"
                className="block font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-muted"
              >
                Organization (optional)
              </label>
              <input
                id="cyber-request-org-name"
                type="text"
                value={organizationName}
                onChange={(event) => setOrganizationName(event.target.value)}
                placeholder="Acme Security"
                className="w-full rounded-md border border-line bg-transparent px-3 py-2 font-libre text-[14px] text-ink outline-none focus:border-ink"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="cyber-request-use-case"
              className="block font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-muted"
            >
              Use case
            </label>
            <textarea
              id="cyber-request-use-case"
              required
              rows={3}
              maxLength={2000}
              value={useCase}
              onChange={(event) => setUseCase(event.target.value)}
              placeholder="Briefly describe how your team plans to use this model."
              className="w-full resize-y rounded-md border border-line bg-transparent px-3 py-2 font-libre text-[14px] text-ink outline-none focus:border-ink"
            />
          </div>

          {error ? (
            <p role="alert" className="m-0 font-libre text-[13px] text-red-600">
              {error}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              className="cursor-pointer rounded-md border border-line bg-transparent px-3.5 py-2 font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-muted hover:border-ink hover:text-ink"
              onClick={handleClose}
              type="button"
            >
              Cancel
            </button>
            <button
              className="cursor-pointer rounded-md border border-ink bg-ink px-4 py-2 font-site-mono text-[10px] font-medium uppercase tracking-[0.06em] text-paper hover:bg-transparent hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              disabled={submitting || !useCase.trim() || !email.trim()}
              type="submit"
            >
              {submitting ? "Submitting…" : "Submit request"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
};

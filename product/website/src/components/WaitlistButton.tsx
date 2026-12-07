import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { productApiBaseUrl } from "../api/client";
import { PixelIcon } from "./design/PixelIcon";
import StickerPeel from "./sticker-peel/StickerPeel";
import "./waitlist.css";

/**
 * The waitlist: a native form in a drawer, not an embedded Typeform.
 *
 * A DRAWER from the right rather than a page or a centred modal: the trigger
 * lives in the nav on every page, and the page the reader was convinced by
 * stays visible behind the form — a signup is a low-commitment aside, not a
 * destination. The element underneath is still a <dialog> opened with
 * showModal(), so the focus trap, the Escape key and the top layer come from
 * the platform; the drawer is only its costume.
 *
 * TWO PIECES, not one. WaitlistDrawer holds the form and owns its own
 * lifecycle; WaitlistButton wraps it with a trigger for the plain case.
 * They separate because of the mobile nav sheet: a drawer whose state lives
 * in its trigger dies with the menu that hosted the trigger — the sheet
 * closes, the button unmounts, and the form it just opened goes with it.
 * The sheet therefore renders its own trigger and mounts the drawer OUTSIDE
 * itself, handing it a way back to the menu.
 *
 * Submissions go to the API (POST /api/v1/waitlist), which records the row
 * and sends the welcome email for a first signup. The form treats a repeat
 * email as success, because the endpoint does — who is already on the list
 * is not the browser's business.
 *
 * PORTALLED INTO .gr-root, not document.body. Custom properties resolve
 * through the DOM tree even for a top-layer dialog, so this is what puts the
 * design system's tokens in scope — the drawer is set in gr-heading,
 * gr-label and gr-button like everything else, instead of a private copy of
 * the system in rem. (Same lesson as SectionFab.)
 */

const COMPANY_SIZES = [
  "1-10",
  "11-50",
  "51-200",
  "201-500",
  "501-1000",
  "1001-5000",
  "5001+",
] as const;

const INTERESTS = [
  "Trying Gradiated's post-training tools",
  "Talking to an AI researcher to help our strategy",
  "Just curious about Gradiated",
] as const;

/** Matches the drawer's slide-out duration in waitlist.css. A timer rather
 *  than transitionend, which never fires under reduced motion. */
const CLOSE_MS = 240;

type Phase = "idle" | "submitting" | "done";

const THANKS_MS = 4000;

const thanks = (
  <>
    <div aria-hidden className="gr-waitlist-chippy">
      <StickerPeel
        draggable={false}
        imageSrc="/brand/waitlist/sticker-chippy.webp"
        rotate={-6}
        width={120}
      />
    </div>
    <h2 className="gr-heading">Thank you for your interest!</h2>
    <p className="gr-body gr-muted">
      We&rsquo;ll be in touch shortly on your registered email address.
    </p>
  </>
);

/** The signup itself, shared by the drawer and the /waitlist/ page. `head`
 *  sits above the fields and goes when the form is sent; `onDone` adds a
 *  Done button to the confirmation. Without it, the thanks covers the form
 *  for a few seconds and an empty form comes back. */
export const WaitlistForm = ({
  autoFocus = true,
  head,
  onDone,
}: {
  /** Off on a page, where a keyboard springing up on arrival is unasked. */
  autoFocus?: boolean;
  head?: ReactNode;
  onDone?: () => void;
}) => {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (phase !== "done" || onDone) return;

    const leave = window.setTimeout(() => setLeaving(true), THANKS_MS);
    const back = window.setTimeout(() => {
      setRound((value) => value + 1);
      setLeaving(false);
      setPhase("idle");
    }, THANKS_MS + CLOSE_MS);

    return () => {
      window.clearTimeout(leave);
      window.clearTimeout(back);
    };
  }, [phase, onDone]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (phase === "submitting") return;
    const form = new FormData(event.currentTarget);
    const interests = form.getAll("interest").map(String);
    if (interests.length === 0) {
      setError("Pick at least one thing you're interested in.");
      return;
    }

    const body = {
      fullName: String(form.get("fullName") ?? "").trim(),
      email: String(form.get("email") ?? "").trim(),
      companySize: String(form.get("companySize") ?? ""),
      monthlyTokenSpendUsd: String(
        form.get("monthlyTokenSpendUsd") ?? "",
      ).trim(),
      motivation: interests.join("; "),
    };
    setPhase("submitting");
    setError(null);
    try {
      const response = await fetch(`${productApiBaseUrl}/api/v1/waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setPhase("done");
    } catch {
      setPhase("idle");
      setError("That didn't go through. Please try again in a moment.");
    }
  };

  if (phase === "done" && onDone)
    return (
      <div className="gr-waitlist-done" role="status">
        {thanks}
        <button
          className="gr-button gr-button--main gr-waitlist-submit"
          type="button"
          onClick={onDone}
        >
          Done
        </button>
      </div>
    );

  return (
    <>
      {head}

      <div className="gr-waitlist-stage">
        <form
          key={round}
          className="gr-waitlist-form"
          onSubmit={submit}
          inert={phase === "done"}
        >
          <label>
            <span className="gr-label">Full name</span>
            <input
              autoFocus={autoFocus}
              name="fullName"
              type="text"
              required
              maxLength={200}
              placeholder="Ada Lovelace"
              autoComplete="name"
            />
          </label>

          <label>
            <span className="gr-label">Work email</span>
            <input
              name="email"
              type="email"
              required
              maxLength={320}
              placeholder="name@example.com"
              autoComplete="email"
            />
          </label>

          <label>
            <span className="gr-label">How big is your company?</span>
            <select name="companySize" required defaultValue="">
              <option value="" disabled>
                Select company size
              </option>
              {COMPANY_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} employees
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="gr-label">Estd monthly token spend (USD)</span>
            <input
              name="monthlyTokenSpendUsd"
              type="text"
              inputMode="decimal"
              required
              maxLength={100}
              placeholder="2,500"
            />
          </label>

          <fieldset className="gr-waitlist-choices">
            <legend className="gr-label">I&rsquo;m interested in</legend>
            {INTERESTS.map((interest) => (
              <label className="gr-waitlist-choice" key={interest}>
                <input
                  className="gr-visually-hidden"
                  name="interest"
                  type="checkbox"
                  value={interest}
                />
                <span aria-hidden className="gr-waitlist-box">
                  <PixelIcon name="check" />
                </span>
                <span>{interest}</span>
              </label>
            ))}
          </fieldset>

          {error ? (
            <p className="gr-body gr-waitlist-error" role="alert">
              {error}
            </p>
          ) : null}

          <button
            className="gr-button gr-button--main gr-waitlist-submit"
            type="submit"
            disabled={phase === "submitting"}
          >
            {phase === "submitting" ? "Joining…" : "Join waitlist"}
          </button>
        </form>

        {phase === "done" ? (
          <div
            className={`gr-waitlist-done gr-waitlist-thanks${leaving ? " gr-waitlist-thanks--leaving" : ""}`}
            role="status"
          >
            {thanks}
          </div>
        ) : null}
      </div>
    </>
  );
};

export const WaitlistDrawer = ({
  onExited,
  handoff,
}: {
  /** The exit has finished; the owner should unmount the drawer now. */
  onExited: () => void;
  /** Present when the drawer was opened from a panel already standing at
   *  the right edge (the mobile nav sheet). The drawer then skips its own
   *  slide-in and swaps content in place — to the reader the panel never
   *  left — and shows a back arrow whose openMenu brings the menu back the
   *  same way. */
  handoff?: { openMenu: () => void };
}) => {
  const [closing, setClosing] = useState(false);
  const [returning, setReturning] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  /* No JS scroll lock here: waitlist.css holds it via body:has(dialog[open]).
     An inline-style lock cannot be shared with the nav sheet — whichever
     panel unmounts second would restore a stale value and unlock the page
     under the one still open. */
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  /* Leaves the way it came: the closing class plays the slide-out, and the
     owner unmounts the drawer once it has left the screen. Cancel (Escape)
     is intercepted so even the platform's own close goes through the exit. */
  const close = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onExited, CLOSE_MS);
  };

  /* Back is not close: the panel stays, the form's content slides away, and
     the menu is standing underneath by the time the dialog leaves the top
     layer — the reverse of the swap that opened it. */
  const backToMenu = () => {
    if (closing) return;
    setReturning(true);
    handoff?.openMenu();
    close();
  };

  return createPortal(
    <dialog
      className={`gr-waitlist-drawer${closing ? " gr-waitlist-drawer--closing" : ""}${handoff ? " gr-waitlist-drawer--handoff" : ""}${returning ? " gr-waitlist-drawer--returning" : ""}`}
      ref={dialogRef}
      aria-label="Join the Gradiated post-training waitlist"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        /* The backdrop is part of the dialog's own box: a click whose
           target is the dialog element itself landed outside the
           drawer's content, which is a dismissal. */
        if (event.target === dialogRef.current) close();
      }}
    >
      <div className="gr-waitlist-body">
        {handoff ? (
          <button
            aria-label="Back to menu"
            className="gr-waitlist-back"
            type="button"
            onClick={backToMenu}
          >
            <PixelIcon name="arrow-left" />
            Menu
          </button>
        ) : null}
        <WaitlistForm
          head={
            <header className="gr-waitlist-head">
              <h2 className="gr-heading">Join the post-training waitlist</h2>
              <p className="gr-body gr-muted">
                Post-training is not yet available for self serve. Tell us about
                your workload, and we&rsquo;ll be in touch when access is
                available.
              </p>
            </header>
          }
          onDone={close}
        />
      </div>
    </dialog>,
    document.querySelector(".gr-root") ?? document.body,
  );
};

/** Trigger and drawer in one, for call sites that outlive the drawer. A
 *  trigger inside the mobile nav sheet must NOT use this — see the file
 *  comment — the sheet renders its own button and mounts the drawer
 *  outside itself. */
export const WaitlistButton = ({
  className,
  children = "Join post-training waitlist",
}: {
  className?: string;
  children?: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={triggerRef}
        className={`gr-waitlist-trigger ${className ?? ""}`}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      {open && (
        <WaitlistDrawer
          onExited={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
        />
      )}
    </>
  );
};

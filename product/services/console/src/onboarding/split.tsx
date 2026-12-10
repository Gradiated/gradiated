import type { ReactNode } from "react";

import { Mascot, type MascotPose } from "@/onboarding/mascot";
import { PixelIcon } from "@/onboarding/pixel-icon";

/* The story on the left, the work on the right, on one ground. `scroll`
   lets the right half scroll on its own. */
export const Split = ({
  pose,
  title,
  lede,
  actions,
  back,
  children,
  scroll = false,
}: {
  pose: MascotPose;
  title: string;
  lede: ReactNode;
  actions?: ReactNode;
  /* A way back a step: an arrow top left, opposite the theme switch. */
  back?: { label: string; onClick: () => void };
  children: ReactNode;
  scroll?: boolean;
}) => (
  <div className="split">
    <aside className="split-aside">
      <Mascot pose={pose} />
      <h1 className="split-title">{title}</h1>
      <div className="split-lede">{lede}</div>
      {actions ? <div className="split-actions">{actions}</div> : null}
      {back ? (
        <button
          aria-label={back.label}
          className="stage-theme split-back"
          onClick={back.onClick}
          title={back.label}
          type="button"
        >
          <PixelIcon name="arrow-left" />
        </button>
      ) : null}
    </aside>
    <main className="split-main" data-scroll={scroll || undefined}>
      {children}
    </main>
  </div>
);

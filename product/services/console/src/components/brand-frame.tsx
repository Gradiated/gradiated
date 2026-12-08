import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type RailState = "todo" | "current" | "working" | "done";

export interface RailItem {
  label: string;
  state: RailState;
  href?: string;
}

export const ONBOARDING_JOURNEY = [
  "Create your account",
  "Set up your organization",
  "Train your first model",
] as const;

export const journeyItems = (current: number): RailItem[] =>
  ONBOARDING_JOURNEY.map((label, index) => ({
    label,
    state: index < current ? "done" : index === current ? "current" : "todo",
  }));

const STATE_LABEL: Record<RailState, string | undefined> = {
  todo: undefined,
  current: "current step",
  working: "in progress",
  done: "done",
};

export const RailList = ({
  title,
  items,
}: {
  title: string;
  items: RailItem[];
}) => (
  <nav aria-label={title}>
    <span className="brand-rail-title">{title}</span>
    <ol>
      {items.map((item) => {
        const content = (
          <>
            <span aria-hidden className="brand-rail-marker" />
            <span>{item.label}</span>
            {STATE_LABEL[item.state] ? (
              <span className="sr-only">, {STATE_LABEL[item.state]}</span>
            ) : null}
          </>
        );

        return (
          <li key={item.label}>
            {item.href ? (
              <a
                className="brand-rail-item"
                data-state={item.state}
                href={item.href}
              >
                {content}
              </a>
            ) : (
              <span className="brand-rail-item" data-state={item.state}>
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  </nav>
);

/* The website's rail: the vertical wordmark over whatever the page lists. */
export const BrandFrame = ({
  rail,
  footer,
  className,
  children,
}: {
  rail?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) => (
  <div className="brand flex min-h-svh">
    <aside className="brand-rail max-md:hidden">
      <a className="brand-rail-wordmark" href="https://gradiated.com">
        <img alt="Gradiated" src="/brand/wordmark-hx-white.svg" />
      </a>
      <div className="flex flex-col gap-8">
        {rail}
        {footer}
      </div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header
        className="flex h-14 items-center px-5 md:hidden"
        style={{ background: "var(--brand-rail)" }}
      >
        <img
          alt="Gradiated"
          className="h-5 w-auto invert"
          src="/brand/gradiated-full.svg"
        />
      </header>
      <main className={cn("flex min-w-0 flex-1 flex-col", className)}>
        {children}
      </main>
    </div>
  </div>
);

import * as React from "react";

import { cn } from "@/lib/utils";

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
  id: string;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

const useTabsContext = () => {
  const ctx = React.useContext(TabsContext);
  if (!ctx) throw new Error("Tabs.* must be used within <Tabs>");
  return ctx;
};

const Tabs = ({
  value,
  onValueChange,
  className,
  children,
}: {
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  children: React.ReactNode;
}) => {
  const id = React.useId();
  return (
    <TabsContext.Provider value={{ value, onValueChange, id }}>
      <div className={cn("w-full", className)}>{children}</div>
    </TabsContext.Provider>
  );
};

/* Ids that tie a tab to its panel; values may hold any character. */
const tabId = (base: string, value: string) =>
  `${base}-tab-${encodeURIComponent(value)}`;
const panelId = (base: string, value: string) =>
  `${base}-panel-${encodeURIComponent(value)}`;

const TAB_KEYS = ["ArrowLeft", "ArrowRight", "Home", "End"];

/* Arrow keys, Home and End move between tabs and select the one reached;
   Tab moves past the list, which is one stop in the page's order. */
const moveFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
  if (!TAB_KEYS.includes(event.key)) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]:not(:disabled)',
    ),
  );
  const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
          tabs.length;
  tabs[next]?.focus();
  tabs[next]?.click();
};

/* The tab that holds the list's place in the page's tab order: the selected
   one, or the first when none is selected. */
const TabStopContext = React.createContext<string | undefined>(undefined);

const TabsList = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, onKeyDown, children, ...props }, ref) => {
  const ctx = useTabsContext();
  const values = React.Children.toArray(children).flatMap((child) =>
    React.isValidElement<{ value?: unknown }>(child) &&
    typeof child.props.value === "string"
      ? [child.props.value]
      : [],
  );
  const stop = !values.length
    ? undefined
    : values.includes(ctx.value)
      ? ctx.value
      : values[0]!;
  // Tabs nested deeper than the list's children are not seen above; for
  // them the stop is set on the rendered tabs after each render instead.
  const list = React.useRef<HTMLDivElement | null>(null);
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      list.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  React.useLayoutEffect(() => {
    if (values.length || !list.current) return;
    const tabs = Array.from(
      list.current.querySelectorAll<HTMLElement>('[role="tab"]'),
    );
    const selected = tabs.find(
      (tab) => tab.getAttribute("aria-selected") === "true",
    );
    tabs.forEach((tab) => {
      tab.tabIndex = tab === (selected ?? tabs[0]) ? 0 : -1;
    });
  });

  return (
    <div
      ref={setRef}
      role="tablist"
      aria-orientation="horizontal"
      className={cn("flex h-10 items-center gap-1 border-b", className)}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!event.defaultPrevented) moveFocus(event);
      }}
      {...props}
    >
      <TabStopContext.Provider value={stop}>{children}</TabStopContext.Provider>
    </div>
  );
});
TabsList.displayName = "TabsList";

const TabsTrigger = ({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: React.ReactNode;
}) => {
  const ctx = useTabsContext();
  const stop = React.useContext(TabStopContext);
  const active = ctx.value === value;
  return (
    <button
      type="button"
      role="tab"
      id={tabId(ctx.id, value)}
      aria-selected={active}
      aria-controls={active ? panelId(ctx.id, value) : undefined}
      tabIndex={(stop ?? ctx.value) === value ? 0 : -1}
      onClick={() => ctx.onValueChange(value)}
      className={cn(
        "relative -mb-px inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors",
        active
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
};

const TabsContent = ({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: React.ReactNode;
}) => {
  const ctx = useTabsContext();
  if (ctx.value !== value) return null;
  return (
    <div
      role="tabpanel"
      id={panelId(ctx.id, value)}
      aria-labelledby={tabId(ctx.id, value)}
      className={cn("pt-6", className)}
    >
      {children}
    </div>
  );
};

export { Tabs, TabsList, TabsTrigger, TabsContent };

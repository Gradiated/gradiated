import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { CurrentUser } from "@/api/queries";
import {
  BookOpen,
  Building2,
  LogOut,
  MessageSquare,
  Settings,
} from "@/components/pixel-icons";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { setTheme, useTheme, type Theme } from "@/lib/theme";
import {
  STATUS_PAGE_URL,
  useSystemStatus,
  type StatusLevel,
} from "@/lib/system-status";
import { cn } from "@/lib/utils";
import { PixelIcon } from "@/onboarding/pixel-icon";

/* The account menu, laid out like Vercel's: who you are with a way to
   settings, then the things you reach for (feedback, theme, docs), sign
   out, and the platform's status at the foot. Labels on the left, icons on
   the right. */

const WEBSITE_URL =
  (import.meta.env.VITE_WEBSITE_URL as string | undefined) ||
  "https://gradiated.com";
const FEEDBACK_URL = "mailto:hello@gradiated.com?subject=Console%20feedback";

const ROW = "h-10 justify-between gap-6 px-3 text-sm";

export const AccountMenuContent = ({
  user,
  open,
  organizations,
  signOutFailed,
  onSignOut,
}: {
  user: CurrentUser | undefined;
  open: boolean;
  organizations: ReactNode;
  signOutFailed: boolean;
  onSignOut: () => void;
}) => (
  <>
    <DropdownMenuItem asChild className="items-center gap-6 px-3 py-3">
      <Link to="/settings" aria-label="Settings">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium">{user?.name}</span>
          <span className="truncate text-muted-foreground">{user?.email}</span>
        </span>
        <Settings className="size-6 text-muted-foreground" />
      </Link>
    </DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={cn(ROW, "[&>svg:last-child]:hidden")}>
        Switch organization
        <Building2 className="size-6 text-muted-foreground" />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-56 rounded-lg">
        {organizations}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <DropdownMenuItem asChild className={ROW}>
      <a href={FEEDBACK_URL}>
        Feedback
        <MessageSquare className="size-6 text-muted-foreground" />
      </a>
    </DropdownMenuItem>
    <ThemeRow />
    <DropdownMenuItem asChild className={ROW}>
      <a href={`${WEBSITE_URL}/docs/`} target="_blank" rel="noreferrer">
        Docs
        <BookOpen className="size-6 text-muted-foreground" />
      </a>
    </DropdownMenuItem>
    <DropdownMenuItem
      className={cn(ROW, signOutFailed && "text-destructive")}
      onSelect={(event) => {
        event.preventDefault();
        onSignOut();
      }}
    >
      {signOutFailed ? "Sign out failed. Retry" : "Log out"}
      <LogOut className="size-6 text-muted-foreground" />
    </DropdownMenuItem>
    <DropdownMenuSeparator className="mb-0" />
    <StatusRow open={open} />
  </>
);

/* Choosing on the row toggles; choosing a side picks it. The menu stays
   open so the change can be seen. */
const ThemeRow = () => {
  const theme = useTheme();

  return (
    <DropdownMenuItem
      className={cn(ROW, "py-0")}
      onSelect={(event) => {
        event.preventDefault();
        setTheme(theme === "dark" ? "light" : "dark");
      }}
    >
      Theme
      <span
        aria-label={`${theme === "dark" ? "Dark" : "Light"} theme`}
        className="flex rounded-full border p-0.5"
      >
        {(["light", "dark"] as const satisfies readonly Theme[]).map((t) => (
          <span
            key={t}
            aria-hidden
            className={cn(
              "grid size-7 place-items-center rounded-full text-muted-foreground",
              theme === t &&
                "bg-background text-foreground shadow-xs ring-1 ring-border",
            )}
            onClick={(event) => {
              event.stopPropagation();
              setTheme(t);
            }}
          >
            <PixelIcon
              className="size-4"
              name={t === "light" ? "sun" : "moon"}
            />
          </span>
        ))}
      </span>
    </DropdownMenuItem>
  );
};

const LEVEL_STYLE: Record<StatusLevel, { text: string; dot: string }> = {
  ok: { text: "text-success", dot: "bg-success" },
  minor: {
    text: "text-amber-700 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  major: { text: "text-destructive", dot: "bg-destructive" },
  maintenance: {
    text: "text-sky-700 dark:text-sky-300",
    dot: "bg-sky-500",
  },
};

const StatusRow = ({ open }: { open: boolean }) => {
  const status = useSystemStatus(open);
  const known = status.data ?? undefined;
  const style = known ? LEVEL_STYLE[known.level] : undefined;

  return (
    <DropdownMenuItem
      asChild
      className={cn(
        "-mx-1 -mb-1 h-11 justify-between gap-6 rounded-none rounded-b-lg bg-muted/60 px-4 text-sm",
        style?.text ?? "text-muted-foreground",
      )}
    >
      <a href={STATUS_PAGE_URL} target="_blank" rel="noreferrer">
        {known
          ? known.description
          : status.isPending && open
            ? "Checking status…"
            : "System status"}
        <span
          aria-hidden
          className={cn(
            "size-2.5 rounded-full",
            style?.dot ?? "bg-muted-foreground/40",
          )}
        />
      </a>
    </DropdownMenuItem>
  );
};

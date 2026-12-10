import { Bell } from "@/components/pixel-icons";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useNotifications } from "@/lib/notifications";
import { cn } from "@/lib/utils";

/* The header's bell: a quiet dot when something is new, and a panel that
   lists it. Closing the panel marks everything read so unread markers stay
   visible while it is open. */
export const NotificationsBell = () => {
  const { notifications, unread, isUnread, markAllRead } = useNotifications();

  return (
    <Popover onOpenChange={(open) => (!open ? markAllRead() : undefined)}>
      <PopoverTrigger asChild>
        <Button
          aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
          className="relative mr-3 ml-auto text-muted-foreground hover:text-foreground"
          size="icon"
          variant="ghost"
        >
          <Bell className="size-6" />
          {unread ? (
            <span
              aria-hidden
              className="absolute top-1.5 right-1.5 size-2 rounded-full bg-success ring-2 ring-background"
            />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 rounded-xl p-0">
        <p className="border-b px-4 py-3 text-sm font-medium">Notifications</p>
        {notifications.length ? (
          <ul className="max-h-96 overflow-y-auto py-1">
            {notifications.map((n) => (
              <li key={n.id}>
                <a
                  className="flex gap-3 px-4 py-3 text-sm hover:bg-accent"
                  href={n.href}
                  {...(n.href?.startsWith("http")
                    ? { target: "_blank", rel: "noreferrer" }
                    : {})}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1.5 size-2 shrink-0 rounded-full",
                      isUnread(n.id) ? "bg-success" : "bg-transparent",
                    )}
                  />
                  <span className="grid gap-0.5">
                    <span className="font-medium">{n.title}</span>
                    {n.body ? (
                      <span className="text-muted-foreground">{n.body}</span>
                    ) : null}
                    <time
                      className="text-xs text-muted-foreground"
                      dateTime={n.createdAt}
                    >
                      {new Date(n.createdAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </time>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid place-items-center gap-2 px-6 py-10 text-center">
            <Bell className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">You're all caught up</p>
            <p className="text-sm text-muted-foreground">
              Updates about your runs and account will show up here.
            </p>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
};

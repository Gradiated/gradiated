import { Info } from "@/components/pixel-icons";
import type { ReactNode } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** An (i) beside a chart's title that explains what the chart shows. */
export const InfoTip = ({
  label = "What this shows",
  children,
}: {
  label?: string;
  children: ReactNode;
}) => (
  <TooltipProvider>
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="inline-flex text-muted-foreground hover:text-foreground"
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="w-80 space-y-2.5 p-3 text-xs leading-5">
        {children}
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

/** One line of an InfoTip's key: the mark a series draws, then what it means. */
export const Key = ({
  mark,
  color,
  children,
}: {
  mark: "solid" | "dashed" | "dot" | "faint" | "diagonal";
  color?: string;
  children: ReactNode;
}) => (
  <div className="flex items-center gap-2.5">
    <span className="flex w-5 shrink-0 justify-center">
      {mark === "dot" ? (
        <span
          className="size-2 rounded-full bg-[#b0442c]"
          style={color ? { background: color } : undefined}
        />
      ) : (
        <span
          className={cn(
            "h-0 w-5 border-t-2",
            mark === "dashed" && "border-dashed",
            mark === "diagonal" && "border-dashed opacity-60",
            mark === "faint" && "opacity-40",
          )}
          style={color ? { borderColor: color } : undefined}
        />
      )}
    </span>
    <span>{children}</span>
  </div>
);

/** Series labels under a chart. */
export const Legend = ({
  items,
}: {
  items: { label: string; color: string; dashed?: boolean; dot?: boolean }[];
}) => (
  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {items.map((item) => (
      <span key={item.label} className="inline-flex items-center gap-1.5">
        {item.dot ? (
          <span
            className="size-2 rounded-full"
            style={{ background: item.color }}
          />
        ) : (
          <span
            className={cn("h-0 w-3 border-t-2", item.dashed && "border-dashed")}
            style={{ borderColor: item.color }}
          />
        )}
        {item.label}
      </span>
    ))}
  </div>
);

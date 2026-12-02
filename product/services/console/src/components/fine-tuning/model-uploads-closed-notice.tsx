import { TriangleAlert } from "lucide-react";

import { CopyStateIcon } from "@/components/copy-state-icon";
import { Button } from "@/components/ui/button";
import { copyLabel, useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";

export const ModelUploadsClosedNotice = ({ command }: { command: string }) => {
  const { state, copy } = useCopyToClipboard();

  return (
    <div
      role="alert"
      className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm"
    >
      <div className="flex items-start gap-2 font-medium text-amber-900 dark:text-amber-300">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>Model uploads have moved to grad artifacts.</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Upload this adapter with the grad CLI, then publish the resulting
        artifact as a model version:
      </p>
      <div className="flex items-center gap-2 rounded-md border bg-background/80 px-2.5 py-2">
        <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
          {command}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 px-2 text-xs"
          onClick={() => void copy(command)}
        >
          <CopyStateIcon state={state} className="size-3.5" />
          {copyLabel(state, "Copy")}
        </Button>
      </div>
    </div>
  );
};

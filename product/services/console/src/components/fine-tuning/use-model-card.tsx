import { CopyStateIcon } from "@/components/copy-state-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { copyLabel, useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { usePrivateModelName } from "@/hooks/use-private-model-name";
import type { TaskRow, VersionView } from "@/store/fine-tuning-types";

/* How to call the selected version: the model string to put in your code. */
export const UseModelCard = ({
  task,
  version,
  production,
}: {
  task: TaskRow;
  version: VersionView;
  production: VersionView | undefined;
}) => {
  const modelName = usePrivateModelName();
  const id = version.is_production
    ? modelName(task.name)
    : modelName(task.name, version.name);
  const currentModel =
    production && production.id !== version.id
      ? modelName(task.name)
      : task.comparison_model_id;
  const { state: copyState, copy } = useCopyToClipboard();
  const servable = version.status === "available";

  return (
    <section aria-labelledby="use-title">
      <Card className="shadow-sm">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b p-4">
          <h2 id="use-title" className="text-sm font-medium">
            Use in your code
          </h2>
          <Button
            variant="outline"
            size="sm"
            disabled={!servable}
            onClick={() => void copy(id)}
          >
            <CopyStateIcon state={copyState} className="size-4" />
            {copyLabel(copyState, "Copy model id")}
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 p-4">
          {servable ? (
            <>
              <p className="text-sm text-muted-foreground">
                Change the model string in your code.
                {version.is_production ? (
                  <>
                    {" "}
                    <span className="font-mono">{id}</span> points at the
                    production version, currently{" "}
                    <span className="font-mono">{version.name}</span>.
                  </>
                ) : (
                  <>
                    {" "}
                    Adapters may load on first request, which can take longer
                    than a warm request.
                  </>
                )}
              </p>
              <pre className="overflow-x-auto rounded-lg border bg-muted p-4 font-mono text-xs leading-6">
                {currentModel ? (
                  <div className="text-destructive">
                    <span className="select-none">- </span>model: "
                    {currentModel}"
                  </div>
                ) : null}
                <div className="text-emerald-700">
                  <span className="select-none">+ </span>model: "{id}"
                </div>
              </pre>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              This version is not servable yet. Its model string appears here
              once it is.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
};

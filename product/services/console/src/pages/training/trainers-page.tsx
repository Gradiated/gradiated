import { Link, useNavigate } from "@tanstack/react-router";
import { Cpu, MessagesSquare, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { TrainersTable } from "@/components/training/trainer-views";
import {
  EmptyState,
  LoadMore,
  TableCard,
} from "@/components/training/training-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTrainers } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const TrainersPage = () => {
  const { workspaceId } = useProductContext();

  return <TrainersPageBody key={workspaceId} />;
};

const TrainersPageBody = () => {
  const navigate = useNavigate();
  const [queryText, setQueryText] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(queryText.trim()), 250);
    return () => clearTimeout(timer);
  }, [queryText]);

  const trainers = useTrainers(debounced);
  const rows = trainers.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <ConsolePage
      page="training"
      title="Trainers"
      description="LoRA adapters driven op by op for custom training loops and interactive sampling sessions."
      width="wide"
      actions={
        <Button asChild variant="outline">
          <Link to="/training/playground">
            <MessagesSquare />
            Open Playground
          </Link>
        </Button>
      }
    >
      <div className="mb-4 flex items-center justify-end gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Filter trainers"
            placeholder="Filter by name or id"
            value={queryText}
            onChange={(event) => setQueryText(event.target.value)}
            className="bg-card pl-9"
          />
        </div>
      </div>

      {trainers.isError ? (
        <LoadFailed
          subject="trainers"
          retrying={trainers.isFetching}
          onRetry={() => void trainers.refetch()}
          className="rounded-xl border bg-card"
        />
      ) : !trainers.isPending && !rows.length ? (
        <EmptyState
          icon={debounced ? <Search /> : <Cpu />}
          title={debounced ? "No trainers match" : "No trainers yet"}
          description={
            debounced ? (
              "Try a different name or trainer id."
            ) : (
              <>
                Start one with{" "}
                <code className="font-mono text-xs">
                  client.trainers.create(...)
                </code>{" "}
                or open a sample session in the Training Playground.
              </>
            )
          }
          action={
            debounced ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setQueryText("")}
              >
                Clear filter
              </Button>
            ) : (
              <Button asChild size="sm">
                <Link to="/training/playground">
                  <MessagesSquare />
                  Open Playground
                </Link>
              </Button>
            )
          }
        />
      ) : (
        <TableCard
          label="Trainers"
          busy={trainers.isPending}
          footer={
            <LoadMore
              hasMore={trainers.hasNextPage}
              loading={trainers.isFetchingNextPage}
              onLoad={() => void trainers.fetchNextPage()}
            />
          }
        >
          <TrainersTable
            trainers={rows}
            loading={trainers.isPending}
            onSelectTrainer={(trainer) =>
              void navigate({
                to: "/training/trainers/$trainerId",
                params: { trainerId: trainer.id },
              })
            }
            renderTrainerLink={(trainer) => (
              <Link
                to="/training/trainers/$trainerId"
                params={{ trainerId: trainer.id }}
                onClick={(event) => event.stopPropagation()}
                className="font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {trainer.name}
              </Link>
            )}
          />
        </TableCard>
      )}
    </ConsolePage>
  );
};

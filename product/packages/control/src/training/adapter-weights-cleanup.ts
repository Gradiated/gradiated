import { inArray, or } from "drizzle-orm";
import { UuidSchema } from "@gradiated/contracts";
import type { ControlDatabase } from "../db/client.js";
import { taskVersions } from "../db/schema/index.js";
import type { ContentStore } from "../traces/storage.js";
import { ADAPTER_WEIGHTS_PREFIX } from "./downloads.js";

type Objects = Pick<ContentStore, "list" | "delete">;

const deleteAll = async (objects: Objects, prefix: string) => {
  for (;;) {
    const { keys } = await objects.list(prefix, { limit: 1000 });
    if (!keys.length) return;
    await objects.delete(keys);
  }
};

const sweep = async (
  database: ControlDatabase,
  objects: Objects,
  root: string,
  summaries: string,
) => {
  let cursor: string | undefined;
  do {
    const page = await objects.list(root, {
      delimiter: "/",
      limit: 1000,
      cursor,
    });
    cursor = page.cursor;
    const ids = page.prefixes.flatMap((prefix) => {
      const id = prefix.slice(root.length, -1);
      return UuidSchema.safeParse(id).success ? [id] : [];
    });
    if (!ids.length) continue;

    const rows = await database
      .select({ id: taskVersions.id, runId: taskVersions.trainingRunId })
      .from(taskVersions)
      .where(
        or(
          inArray(taskVersions.id, ids),
          inArray(taskVersions.trainingRunId, ids),
        ),
      );
    const live = new Set(rows.flatMap((row) => [row.id, row.runId]));
    for (const id of ids.filter((id) => !live.has(id)))
      await deleteAll(objects, `${root}${id}/${summaries}`);
  } while (cursor);
};

export const deleteOrphanedWeightSummaries = async (
  database: ControlDatabase,
  objects: Objects,
) => {
  await sweep(database, objects, ADAPTER_WEIGHTS_PREFIX, "");
  await sweep(database, objects, "runs/", "output/adapter-weights/");
};

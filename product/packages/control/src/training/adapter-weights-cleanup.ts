import { inArray } from "drizzle-orm";
import { UuidSchema } from "@gradiated/contracts";
import type { ControlDatabase } from "../db/client.js";
import { taskVersions } from "../db/schema/index.js";
import type { ContentStore } from "../traces/storage.js";
import { ADAPTER_WEIGHTS_PREFIX } from "./downloads.js";

// Deletes cached weight summaries whose Version no longer exists, whichever
// path deleted it (version delete, run or task cleanup).
export const deleteOrphanedWeightSummaries = async (
  database: ControlDatabase,
  objects: Pick<ContentStore, "list" | "delete">,
) => {
  let cursor: string | undefined;
  do {
    const page = await objects.list(ADAPTER_WEIGHTS_PREFIX, {
      delimiter: "/",
      limit: 1000,
      cursor,
    });
    cursor = page.cursor;
    const ids = page.prefixes.flatMap((prefix) => {
      const id = prefix.slice(ADAPTER_WEIGHTS_PREFIX.length, -1);
      return UuidSchema.safeParse(id).success ? [id] : [];
    });
    if (!ids.length) continue;

    const live = new Set(
      (
        await database
          .select({ id: taskVersions.id })
          .from(taskVersions)
          .where(inArray(taskVersions.id, ids))
      ).map((row) => row.id),
    );
    for (const id of ids.filter((id) => !live.has(id)))
      for (;;) {
        const { keys } = await objects.list(`${ADAPTER_WEIGHTS_PREFIX}${id}/`, {
          limit: 1000,
        });
        if (!keys.length) break;
        await objects.delete(keys);
      }
  } while (cursor);
};

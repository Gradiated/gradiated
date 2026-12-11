import type { ControlDatabase } from "../db/client.js";
import type { ContentStore } from "../traces/storage.js";
import {
  createVersionFileStore,
  versionFileKey,
  versionFileUploadKey,
} from "./version-file-store.js";

// Upload grants last two hours.
const GRACE_MILLISECONDS = 3 * 60 * 60 * 1000;

export const createVersionFileCleanup = (
  database: ControlDatabase,
  objects: ContentStore,
  now: () => Date = () => new Date(),
) => {
  const files = createVersionFileStore(database);

  return async () => {
    const file = await files.cleanupCandidate(
      new Date(now().getTime() - GRACE_MILLISECONDS),
    );
    if (!file) return;

    await objects.delete([versionFileKey(file), versionFileUploadKey(file)]);
    await files.delete(file.id);
  };
};

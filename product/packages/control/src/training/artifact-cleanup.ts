import type { ControlDatabase } from "../db/client.js";
import type { ContentStore } from "../traces/storage.js";
import { createModelUploadStore } from "./upload-store.js";
import {
  createVersionFileStore,
  versionFileKey,
  versionFileUploadKey,
} from "./version-file-store.js";
import { createTrainingStore } from "./store.js";

// Upload grants last two hours; a workflow times out after 24 hours.
const FINISHED_GRACE_MILLISECONDS = 3 * 60 * 60 * 1000;
const ABANDONED_AFTER_MILLISECONDS = 48 * 60 * 60 * 1000;

export const createTrainingArtifactCleanup = (
  database: ControlDatabase,
  objects: ContentStore,
  now: () => Date = () => new Date(),
) => {
  const store = createTrainingStore(database);

  return async () => {
    const at = now().getTime();
    const files = createVersionFileStore(database);
    const file = await files.cleanupCandidate(
      new Date(at - FINISHED_GRACE_MILLISECONDS),
    );
    if (file) {
      await objects.delete([versionFileKey(file), versionFileUploadKey(file)]);
      await files.delete(file.id);
      return;
    }

    // Artifact keys carry no workspace, so the run row must outlive its objects.
    const runId = await store.archivedRunToDelete(
      new Date(at - FINISHED_GRACE_MILLISECONDS),
      new Date(at - ABANDONED_AFTER_MILLISECONDS),
    );
    if (!runId) {
      const uploads = createModelUploadStore(database);
      const upload = await uploads.cleanupCandidate(
        new Date(at - FINISHED_GRACE_MILLISECONDS),
      );
      if (!upload) return;

      const [outputs, inputs] = await Promise.all([
        objects.list(`runs/${upload.id}/`, { limit: 1000 }),
        objects.list(`uploads/${upload.id}/`, { limit: 1000 }),
      ]);
      const keys = [...inputs.keys, ...outputs.keys].slice(0, 1000);
      if (keys.length) await objects.delete(keys);
      else await uploads.delete(upload.id);
      return;
    }

    const page = await objects.list(`runs/${runId}/`, { limit: 1000 });
    if (page.keys.length) {
      await objects.delete(page.keys);
      return;
    }

    await store.deleteRun(runId);
  };
};

-- Fail fast instead of queueing the gateway's reads behind a lock wait.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE UNIQUE INDEX "task_versions_task_artifact_unique" ON "task_versions" USING btree ("task_id",("adapter"->'source'->>'artifact_id')) WHERE "task_versions"."adapter" ? 'source';

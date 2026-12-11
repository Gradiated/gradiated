-- The old product training stack is retired (Gradiated/gradiated#94).
-- Every Version from an old-stack run was deleted first; refuse to run otherwise.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "task_versions" WHERE "training_run_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'task_versions still reference training_runs';
  END IF;
END $$;--> statement-breakpoint
-- The foreign keys to training_runs go first, so the plain DROP TABLE succeeds.
ALTER TABLE "task_versions" DROP CONSTRAINT "task_versions_run_task_fk";--> statement-breakpoint
ALTER TABLE "task_versions" DROP CONSTRAINT "task_versions_training_run_id_training_runs_id_fk";--> statement-breakpoint
ALTER TABLE "task_versions" DROP CONSTRAINT "task_versions_training_run_id_unique";--> statement-breakpoint
ALTER TABLE "task_versions" DROP COLUMN "training_run_id";--> statement-breakpoint
DROP TABLE "training_run_events";--> statement-breakpoint
DROP TABLE "training_runs";--> statement-breakpoint
DROP TABLE "model_uploads";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "training_schedule";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "judge_model_id";--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "default_judge_model";

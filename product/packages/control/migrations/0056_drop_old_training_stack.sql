-- The old product training stack is retired (docs/TRAINING_STACK_RETIREMENT.md).
-- The run foreign keys cascade, so they go before the tables they point at.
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

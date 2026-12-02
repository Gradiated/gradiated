-- Additive change to the live integrations table: GitHub and Slack rows stay as
-- they are and only metadata changes, apart from scanning its few rows for
-- the new constraints. Fail fast instead of queueing traffic behind a lock wait.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "integrations" DROP CONSTRAINT "integrations_provider_check";--> statement-breakpoint
ALTER TABLE "integrations" DROP CONSTRAINT "integrations_status_check";--> statement-breakpoint
ALTER TABLE "integrations" ALTER COLUMN "external_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "integrations" ALTER COLUMN "settings" SET DEFAULT '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "integrations" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "host" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "credentials_key_id" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "credentials_nonce" "bytea";--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "credentials_ciphertext" "bytea";--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "credentials_wrapped_key" "bytea";--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_workspace_fk" FOREIGN KEY ("organization_id","workspace_id") REFERENCES "public"."workspaces"("organization_id","id") ON DELETE cascade ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "integrations_workspace_name_unique" ON "integrations" USING btree ("workspace_id","name") WHERE "integrations"."workspace_id" is not null;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_install_shape_check" CHECK ("integrations"."provider" not in ('github', 'slack') or ("integrations"."external_id" is not null and "integrations"."workspace_id" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_training_shape_check" CHECK ("integrations"."provider" in ('github', 'slack') or ("integrations"."workspace_id" is not null and "integrations"."name" is not null and "integrations"."host" is not null and "integrations"."credentials_key_id" is not null and "integrations"."credentials_nonce" is not null and "integrations"."credentials_ciphertext" is not null and "integrations"."external_id" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_provider_check" CHECK ("integrations"."provider" in ('github', 'slack', 'langfuse', 'langsmith', 'braintrust', 'posthog', 'phoenix', 'huggingface', 'wandb', 'mlflow')) NOT VALID;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_status_check" CHECK ("integrations"."status" in ('pending', 'active', 'failing', 'revoked')) NOT VALID;--> statement-breakpoint
-- Existing rows are GitHub and Slack installs, which satisfy every constraint.
ALTER TABLE "integrations" VALIDATE CONSTRAINT "integrations_workspace_fk";--> statement-breakpoint
ALTER TABLE "integrations" VALIDATE CONSTRAINT "integrations_install_shape_check";--> statement-breakpoint
ALTER TABLE "integrations" VALIDATE CONSTRAINT "integrations_training_shape_check";--> statement-breakpoint
ALTER TABLE "integrations" VALIDATE CONSTRAINT "integrations_provider_check";--> statement-breakpoint
ALTER TABLE "integrations" VALIDATE CONSTRAINT "integrations_status_check";

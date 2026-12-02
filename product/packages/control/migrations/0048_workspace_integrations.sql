CREATE TABLE "workspace_integrations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"host" text NOT NULL,
	"allowed_hosts" text[] NOT NULL,
	"credentials_key_id" text NOT NULL,
	"credentials_nonce" "bytea" NOT NULL,
	"credentials_ciphertext" "bytea" NOT NULL,
	"credentials_wrapped_key" "bytea",
	"status" text DEFAULT 'untested' NOT NULL,
	"last_error" text,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_integrations_provider_check" CHECK ("workspace_integrations"."provider" in ('langfuse', 'langsmith', 'braintrust', 'posthog', 'phoenix', 'huggingface', 'wandb', 'mlflow')),
	CONSTRAINT "workspace_integrations_status_check" CHECK ("workspace_integrations"."status" in ('ok', 'failing', 'untested'))
);
--> statement-breakpoint
ALTER TABLE "workspace_integrations" ADD CONSTRAINT "workspace_integrations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_integrations_workspace_name_unique" ON "workspace_integrations" USING btree ("workspace_id","name");
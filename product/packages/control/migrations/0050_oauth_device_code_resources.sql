ALTER TABLE "oauth_device_codes" ALTER COLUMN "resource" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_device_codes" ADD COLUMN "resources" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "oauth_device_codes" SET "resources" = ARRAY["resource"] WHERE "resource" IS NOT NULL AND cardinality("resources") = 0;--> statement-breakpoint

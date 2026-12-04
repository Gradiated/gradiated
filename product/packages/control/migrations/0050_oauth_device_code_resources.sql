ALTER TABLE "oauth_device_codes" ALTER COLUMN "resource" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_device_codes" ADD COLUMN "resources" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "oauth_device_codes" SET "resources" = ARRAY["resource"] WHERE "resource" IS NOT NULL AND cardinality("resources") = 0;--> statement-breakpoint
-- The token standard cuts OAuth clients over: grado_ access tokens and unprefixed refresh tokens stop working, and their clients sign in again.
-- Additive otherwise: the previous image still runs the device flow, so a rollback needs no migration. The old refresh store and `resource` are dropped later (docs/AUTH_TOKENS.md §7).
DELETE FROM "oauth_access_tokens";--> statement-breakpoint
DELETE FROM "oauth_refresh_tokens";

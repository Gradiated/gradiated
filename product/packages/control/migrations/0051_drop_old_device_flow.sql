-- docs/AUTH_TOKENS.md §7, merge and deploy order item 6: the last contract step of 0050.
-- Merge only after the release that stopped using these (#217) has finished its canary,
-- so no running image writes or reads them.
ALTER TABLE "oauth_device_refresh_tokens" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "oauth_device_refresh_tokens" CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_device_codes" ALTER COLUMN "resources" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "oauth_device_codes" DROP COLUMN "resource";
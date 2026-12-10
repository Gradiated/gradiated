-- Backfill live cyber models in place so new gateway replicas enforce approval
-- on rollout without taking already-live models offline for approved orgs.
ALTER TABLE "models" ADD COLUMN "requires_cyber_access" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "models" SET "requires_cyber_access" = true WHERE "id" IN ('kimi-k3.1-pro-cyber', 'glm-5.3-flash-cyber', 'dealignai/glm-5.3-flash-uncensored-nvfp4', 'dealignai/glm-5.3-flash-uncensored', 'yetalabs/kimi-k3.1-pro-abliterated');--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "cyber_access" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "cyber_access_version" bigint DEFAULT 0 NOT NULL;
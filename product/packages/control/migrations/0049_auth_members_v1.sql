-- grad (the training platform) checks a user token's membership through this
-- view with the read-only role grad_auth_reader. Columns are only ever added; a
-- breaking change ships auth_members_v2 next to it. There is one row per member
-- of a customer organization and workspace of that organization, and, as in the
-- API's access checks, one for verified staff in every customer workspace with
-- the admin role. No row means not a member. status is 'active' only while the
-- organization is active, the workspace is not archived and the membership is
-- active (or the user is verified staff).
CREATE VIEW "auth_members_v1" WITH (security_barrier = true) AS
SELECT
  "users"."id" AS "user_id",
  "workspaces"."id" AS "workspace_id",
  "organizations"."id" AS "organization_id",
  "organizations"."slug" AS "organization_slug",
  "workspaces"."name" AS "workspace_name",
  CASE
    WHEN "users"."is_staff" AND "users"."email_verified" THEN 'admin'
    ELSE "organization_members"."role"
  END AS "role",
  CASE
    WHEN "organizations"."status" = 'active'
      AND "workspaces"."archived_at" IS NULL
      AND (
        ("users"."is_staff" AND "users"."email_verified")
        OR "organization_members"."status" = 'active'
      )
    THEN 'active'
    ELSE 'suspended'
  END AS "status"
FROM "workspaces"
JOIN "organizations" ON "organizations"."id" = "workspaces"."organization_id"
CROSS JOIN "users"
LEFT JOIN "organization_members"
  ON "organization_members"."organization_id" = "workspaces"."organization_id"
  AND "organization_members"."user_id" = "users"."id"
WHERE "organizations"."kind" = 'customer'
  AND (
    "organization_members"."user_id" IS NOT NULL
    OR ("users"."is_staff" AND "users"."email_verified")
  );
--> statement-breakpoint
REVOKE ALL ON "auth_members_v1" FROM PUBLIC;
--> statement-breakpoint
-- The infrastructure bootstrap job grants this too once the view exists, so the
-- grant holds whichever runs first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grad_auth_reader') THEN
    GRANT SELECT ON "auth_members_v1" TO grad_auth_reader;
  END IF;
END
$$;

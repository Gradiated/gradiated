-- Fail fast instead of queueing writers behind a lock wait while dropping
-- triggers on workspaces and organizations.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
DROP TRIGGER IF EXISTS workspaces_grad_state_on_archive ON workspaces;--> statement-breakpoint
DROP TRIGGER IF EXISTS workspaces_grad_state_on_delete ON workspaces;--> statement-breakpoint
DROP TRIGGER IF EXISTS organizations_grad_state_on_status ON organizations;--> statement-breakpoint
DROP FUNCTION IF EXISTS queue_grad_workspace_state_of_workspace();--> statement-breakpoint
DROP FUNCTION IF EXISTS queue_grad_workspace_states_of_organization();--> statement-breakpoint
DROP FUNCTION IF EXISTS queue_grad_workspace_state(uuid, text);--> statement-breakpoint
DROP TABLE IF EXISTS grad_workspace_state_outbox;

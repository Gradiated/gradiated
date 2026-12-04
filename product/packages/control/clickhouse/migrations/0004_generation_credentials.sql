-- docs/AUTH_TOKENS.md §6: a generation made with an access token has no API key.
-- api_key_id becomes nullable (old rows keep their key; the type change is a
-- metadata change, and old parts are converted when read or merged), and two
-- columns name the credential and the OAuth client.
ALTER TABLE generations
  MODIFY COLUMN properties JSON(
    event_schema_version UInt16,
    organization_id UUID,
    workspace_id UUID,
    api_key_id Nullable(UUID),
    model_id String,
    `settlement.slot_id` String,
    status String,
    `usage.charge` Int64,
    `timing.completed_at` DateTime64(6, 'UTC')
  ),
  MODIFY COLUMN api_key_id Nullable(UUID) MATERIALIZED getSubcolumn(properties, 'api_key_id'),
  ADD COLUMN IF NOT EXISTS credential_kind LowCardinality(Nullable(String)) MATERIALIZED coalesce(
    nullIf(toString(getSubcolumn(properties, 'credential_kind')), ''),
    if(isNull(getSubcolumn(properties, 'api_key_id')), NULL, 'api_key')
  ),
  ADD COLUMN IF NOT EXISTS client_id Nullable(String) MATERIALIZED nullIf(toString(getSubcolumn(properties, 'client_id')), '')

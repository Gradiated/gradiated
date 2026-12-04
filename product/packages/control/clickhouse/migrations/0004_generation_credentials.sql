-- The typed api_key_id path cannot become Nullable without rewriting every part,
-- so a generation made without an API key stores the nil UUID there.
ALTER TABLE generations
  ADD COLUMN IF NOT EXISTS credential_kind LowCardinality(Nullable(String)) MATERIALIZED coalesce(
    nullIf(toString(getSubcolumn(properties, 'credential_kind')), ''),
    if(getSubcolumn(properties, 'api_key_id') = toUUID('00000000-0000-0000-0000-000000000000'), NULL, 'api_key')
  ),
  ADD COLUMN IF NOT EXISTS client_id Nullable(String) MATERIALIZED nullIf(toString(getSubcolumn(properties, 'client_id')), '')

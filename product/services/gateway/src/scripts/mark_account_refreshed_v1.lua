-- Marks the account metadata fresh once its ledger replay has succeeded.
--
-- KEYS[1] account hash
-- ARGV[1] metadata_refreshed_at, now, as epoch milliseconds
-- ARGV[2] cyber_access_version read from PostgreSQL
-- ARGV[3] cyber_access_refreshed_at, database read time, as epoch milliseconds
--
-- A missing hash is refused rather than recreated with only this field, which
-- would hide the missing balance from the next refresh.

local function fail(message)
  return redis.error_reply('MARK_ACCOUNT_REFRESHED_V1 ' .. message)
end

if #KEYS ~= 1 or #ARGV ~= 3 then
  return fail('expected one key and three arguments')
end

local _, refreshed_at_error = safe_integer(ARGV[1], 'metadata_refreshed_at')
if refreshed_at_error then return fail(refreshed_at_error) end
local _, version_error = safe_integer(ARGV[2], 'cyber_access_version')
if version_error then return fail(version_error) end
local _, cyber_refreshed_at_error = safe_integer(ARGV[3], 'cyber_access_refreshed_at')
if cyber_refreshed_at_error then return fail(cyber_refreshed_at_error) end

if redis.call('TYPE', KEYS[1]).ok ~= 'hash' then
  return fail('gateway account is missing or invalid')
end

if redis.call('HGET', KEYS[1], 'cyber_access_version') == ARGV[2] then
  redis.call('HSET', KEYS[1], 'metadata_refreshed_at', ARGV[1], 'cyber_access_refreshed_at', ARGV[3])
else
  redis.call('HSET', KEYS[1], 'metadata_refreshed_at', ARGV[1])
end
return 1

-- Admits an eval-lane generation under the eval limits. Every key shares the
-- settlement hash tag, so the organization's own concurrency limit can be read.
--
-- KEYS[1] account hash
-- KEYS[2] the workspace's in-flight eval set: generation_id scored by lease expiry
-- KEYS[3] the workspace's eval request count for the current minute
-- KEYS[4] the organization's in-flight eval set
-- KEYS[5] every in-flight eval
-- ARGV[1] generation_id
-- ARGV[2] organization_id
-- ARGV[3] now, as epoch milliseconds
-- ARGV[4] lease expiry, as epoch milliseconds
-- ARGV[5] workspace concurrency cap
-- ARGV[6] workspace requests per minute
-- ARGV[7] organization concurrency cap (as admit_generation_v1)
-- ARGV[8] prepaid balance per concurrency slot (as admit_generation_v1)
-- ARGV[9] eval share of the organization's limit, in percent
-- ARGV[10] global eval concurrency cap
--
-- Returns 1 admitted, 2 workspace cap reached, 3 per-minute cap reached,
-- 4 organization share reached and 5 global cap reached.

local function fail(message)
  return redis.error_reply('ADMIT_EVAL_V1 ' .. message)
end

if #KEYS ~= 5 or #ARGV ~= 10 then
  return fail('expected five keys and ten arguments')
end
if not valid_uuid(ARGV[1]) then
  return fail('generation_id must be a lowercase UUID')
end
if not valid_uuid(ARGV[2]) then
  return fail('organization_id must be a lowercase UUID')
end

local numbers = {}
local names = {
  [3] = 'now', [4] = 'lease_expiry', [5] = 'workspace_cap', [6] = 'per_minute',
  [7] = 'concurrency_cap', [8] = 'balance_per_slot', [9] = 'share_percent',
  [10] = 'global_cap',
}
for index = 3, 10 do
  local number, message = safe_integer(ARGV[index], names[index])
  if message then return fail(message) end
  if number <= 0 then return fail(names[index] .. ' must be positive') end
  numbers[index] = number
end
local now, lease_expiry = numbers[3], numbers[4]
if lease_expiry <= now then
  return fail('lease_expiry must be later than now')
end
if numbers[9] > 100 then
  return fail('share_percent must be at most 100')
end

local account = redis.call('HMGET', KEYS[1], 'organization_id', 'billing_mode', 'balance')
if account[1] ~= ARGV[2] then
  return fail('gateway account is missing or does not match')
end
local balance, balance_error = safe_integer(account[3], 'balance')
if balance_error then return fail(balance_error) end

-- The organization's limit exactly as admit_generation_v1 computes it.
local organization_limit = numbers[7]
if account[2] == 'prepaid' then
  local funded_limit = math.floor((balance - 1) / numbers[8]) + 1
  organization_limit = math.min(numbers[7], math.max(20, funded_limit))
end
local organization_eval_limit = math.max(1, math.floor(organization_limit * numbers[9] / 100))

for index = 2, 5 do
  if index ~= 3 then
    redis.call('ZREMRANGEBYSCORE', KEYS[index], '-inf', now)
  end
end
if redis.call('ZCARD', KEYS[2]) >= numbers[5] then
  return 2
end
if redis.call('ZCARD', KEYS[4]) >= organization_eval_limit then
  return 4
end
if redis.call('ZCARD', KEYS[5]) >= numbers[10] then
  return 5
end

local count = redis.call('INCR', KEYS[3])
if count == 1 then
  redis.call('PEXPIRE', KEYS[3], 120000)
end
if count > numbers[6] then
  return 3
end

for index = 2, 5 do
  if index ~= 3 then
    redis.call('ZADD', KEYS[index], lease_expiry, ARGV[1])
    if redis.call('PTTL', KEYS[index]) < lease_expiry - now + 60000 then
      redis.call('PEXPIREAT', KEYS[index], lease_expiry + 60000)
    end
  end
end
return 1

# Worker

This TypeScript deployment runs supervised loops. Generation ingestion
moves terminal generation events from Valkey to ClickHouse. Settlement posts
ClickHouse usage to the PostgreSQL ledger. When `CONTENTS_BUCKET` is configured,
trace cleanup removes archived or deleted workspace content from S3.

## Generation ingestion

The loop reads the generation stream through a Valkey consumer group. For each
entry, it inserts the generation into ClickHouse and then acknowledges the
entry. It never acknowledges an entry before ClickHouse confirms the insert.
Entries that another consumer left pending are reclaimed after
`GENERATION_CLAIM_IDLE_MS`.

After each pass, the loop trims the stream. The trim never passes the oldest
pending entry. The loop reads the pending list and the delivery cursor in one
transaction, so a concurrent delivery cannot move the trim or the settlement
boundary past an entry that is not yet in ClickHouse.

## Settlement

Settlement posts one charge per organization for each five-minute slot. One
worker replica holds a PostgreSQL advisory lock and settles. The other replica
waits and takes control if the leader loses its database session.

A slot is eligible when it ends before both of these times:

- The ingestion boundary: the oldest pending stream entry, or the last
  delivered entry when none is pending.
- The current time minus `SETTLEMENT_DELAY_SECONDS`.

The leader validates a whole slot before it posts any charge in that slot. Each
generation must have one set of financial values
(`EGENERATION_FINANCIAL_CONFLICT`). The slot must match, each organization must
occur once, each charge must have generations, and each charged organization
must have a billing account. The
source ID `<slot>:<organization>` makes each posting idempotent. When the
leader restarts, it posts the latest posted slot again. The ledger replays a
posting with the same amount. A posting with a different amount stops
settlement at that slot with `ESETTLEMENT_CONFLICT`.

## Trace cleanup

Every five seconds, the loop checks one page of at most 1,000 objects against
the workspace's archive state and deletes content only for archived or deleted
workspaces. Active workspaces are skipped. S3 lifecycle handles normal expiry
using each batch's retention tag. Changing workspace retention affects new
captures only. Cleanup retries failures and revisits prefixes for late writes.

## Failures

The worker sorts an entry it cannot ingest into one of two kinds.

**Malformed entries are dead-lettered.** No worker build can ever read an entry
with a missing or empty field, properties that are not JSON, or an ID outside
every settlement slot, so a retry cannot succeed. One Lua script copies the
entry's fields to `generation-settled-dead:{settlement-0}`, then acknowledges
and deletes the original, so ingestion, the trim and settlement continue past
it. The script does nothing when another consumer owns the entry. The copy adds
two fields:

- `dead_letter_source_id`: the original stream entry ID.
- `dead_letter_reason`: `EINVALID_STREAM_ENTRY`, `EINVALID_GENERATION_JSON`,
  `EINVALID_STREAM_ID` or `EINVALID_SETTLEMENT_SLOT`, or `EMOVED_BY_OPERATOR`
  for a stalled entry an operator moved (below), which also has
  `dead_letter_note`, the operator's reason.

The loop logs `generation_entry_dead_lettered` with the reason and
`stream_entry_id`, and increments
`gradiated_worker_ingestion_dead_lettered_messages_total{reason}`. The
dead-letter stream is never trimmed. Each pass reports its length as
`gradiated_worker_ingestion_dead_letter_stream_length`, and the
`GenerationEntryDeadLettered` alert fires while it is above zero. A
dead-lettered generation is not billed until an operator replays it:

```sh
gradctl usage dead-letters list
gradctl usage dead-letters replay --id <dead-letter-entry-id>   # preview
gradctl usage dead-letters replay --id <dead-letter-entry-id> --apply
gradctl usage dead-letters replay --id <dead-letter-entry-id> \
  --properties-file repaired.json --apply
gradctl usage dead-letters replay --all --apply
```

Replay re-adds the entry's fields to the generation stream with a new ID, so the
generation settles in the current slot, and deletes the dead-letter entry only
after the add succeeded. Replaying an entry twice does nothing. A new ID repairs
only an `EINVALID_STREAM_ID` or `EINVALID_SETTLEMENT_SLOT` entry; any other
entry needs `--properties-file`, a JSON object that replaces its `properties`
field. Before adding anything, replay checks each entry with the running
worker's own parser (in the pod) and refuses one the worker would reject, so a
replay never dead-letters or stalls the entry again. `--all` skips those
entries, reports them and exits non-zero. Delete an entry with `XDEL` only when
its generation must not be billed.

**Schema rejections stall the stream.** An entry with an additional stream
field (`EUNEXPECTED_STREAM_FIELD`), or properties the event schema rejects
(`EINVALID_GENERATION_EVENT`: an unknown property, a newer schema version or
inconsistent amounts), may only mean this replica is older than the gateway
that wrote it. The worker leaves it pending and does not dead-letter it. It
ingests the other entries of the batch, then fails the pass and retries after
the backoff. The trim and settlement stop at the stalled entry until a worker
that accepts it ingests it, so nothing is lost. Each attempt logs
`generation_entry_stalled` with the reason and `stream_entry_id` and increments
`gradiated_worker_ingestion_stalled_messages_total{reason}`; the
`GenerationStreamStalled` alert fires when this continues. Every worker replica
must accept a new field before any gateway emits it, and the worker must not be
rolled back past that point.

To clear a stall, deploy a worker that accepts the entry; the next pass ingests
it. If no worker ever will, for example because a gateway bug wrote it, move
it to the dead-letter stream so ingestion, the trim and settlement continue,
then replay it once it can be billed. Stream entries cannot be edited, so a
repair is a new entry:

```sh
gradctl usage dead-letters move --id <stream_entry_id> --reason "<why>"   # preview
gradctl usage dead-letters move --id <stream_entry_id> --reason "<why>" --apply
gradctl usage dead-letters list
gradctl usage dead-letters replay --id <dead-letter-entry-id> \
  --properties-file repaired.json --apply
```

`move` moves only an entry the running worker's parser rejects with a stall
reason. Right before the atomic claim, it reads each entry and checks it with
`parseGenerationStreamEntry` from the worker build in the pod, as `replay`
does, and reports only error codes and property paths. It refuses an entry the
parser accepts: a valid entry is not stalled by its content, and one whose
ClickHouse insert keeps failing is retried and delivered many times too, so a
mistyped ID would both bill and dead-letter that generation. It also refuses
an entry the parser rejects with another reason, which the worker dead-letters
itself, an ID that is not pending in the consumer group, and one that was
delivered only once, which may be in a worker's ClickHouse insert right now.
One refused ID refuses the whole command before anything moves. It claims each
entry for the `gradctl` consumer with a script that checks the delivery count
again in the same step, then runs the worker's own dead-letter script,
which copies the entry with `dead_letter_reason` `EMOVED_BY_OPERATOR` and the
`--reason` text as `dead_letter_note`, then acknowledges and deletes the
original. The script moves the entry only while `gradctl` still owns it, so a
worker that ingests or reclaims it first wins. Moving an entry twice does
nothing. Replay the moved entry as it is once a deployed worker accepts it, or
with `--properties-file` to repair its properties.

ClickHouse and Valkey failures never dead-letter: the entry stays pending and
is retried.

If a pending entry leaves the stream before ingestion, Valkey removes it from
the pending list when the loop reclaims it. That generation is not ingested or
billed. The loop logs `generation_entry_deleted` and increments
`gradiated_worker_ingestion_deleted_messages_total`.

A rejected slot stops settlement at that slot. Each failure logs
`worker_loop_failed` with a bounded `error_code`. The loop then restarts with
a backoff that doubles up to 30 seconds. The backoff resets after an attempt
that ran for at least one minute.

## Operation

Deployment reconciliation reads GPU Kubernetes pods using the worker
ServiceAccount. It verifies model process incarnations through the production
SDK before marking them Ready and projecting serving endpoints. No scheduler
certificate issuance, renewal or ACL token is involved.

Each loop writes a readiness file when it is ready and removes it when it
fails or stops:

- `/tmp/gradiated-generation-ingestion-ready`
- `/tmp/gradiated-settlement-ready`

The worker serves Prometheus metrics on `GET /metrics` at `METRICS_PORT`
(default 9464). It exposes no other HTTP service.

## Stream contract

The worker reads `GENERATION_STREAM_KEY`, by default
`generation-settled:{settlement-0}`. It derives the dead-letter stream from that
key and keeps its hash tag, so both share a Valkey Cluster slot. Each stream entry must
have exactly these two fields:

- `generation_id`: the generation UUID.
- `properties`: the JSON form of `GenerationProperties` without `settlement`.

The worker derives `settlement.slot_id` from the stream entry ID. It rejects an
entry that has missing fields, additional fields, or an invalid properties
document. It also rejects an entry whose component amounts do not equal
quantity multiplied by unit price, or whose charge does not equal the sum of
the component amounts. It dead-letters a malformed entry and stalls on a schema
rejection (see Failures).

## Tests

`pnpm check` starts a disposable local Valkey container for the ingestion
integration tests. Set `WORKER_TEST_VALKEY_URL` to use a local Valkey instead.

## Public inference monitoring

`INFERENCE_PROBE_BASE_URL` enables real inference checks through the public API.
The existing verification workspace and user issue short-lived API keys that are
rotated automatically and revoked on shutdown. Keys and response bodies are not
logged. One worker holds a thirty-second Valkey lease; standby workers take over
when it expires. This runs independently of settlement leadership.

Every five seconds the leader discovers available catalog models and deployment
rows independently. Every available catalog model gets a request through normal
gateway routing, including OpenRouter fallback when it has no local replicas.
Decision models use System One based on their catalog type. Models marked
unavailable or retired are excluded. Scaling to zero removes deployment targets
while retaining model requests and their alert metrics.
Every worker also reads the available catalog during metrics scrapes, independently
of probe leadership. The monitoring watchdog compares that inventory with the
leader's routed targets and success gauges, so an older leader cannot silently
omit zero-replica models. Missing catalog telemetry also alerts during a rollback.

For a routing model such as `gradiated/router-1`, the worker sends
`x-gradiated-router-canary: 1` on the routed System One probe. Only the
verification workspace can use this to reach a heads-only base model.
Normal routing and availability checks apply. The gateway counts this probe
as routed traffic and records a priced generation in the verification
workspace, like other routed model probes. The canary exercises the shared
backbone. It cannot verify a trained decision head. Targeted replica checks
keep using the deployment ID alone.

After the routed model requests complete, the leader probes each available
deployment once per minute, staggered across passes, using the exact-deployment
verification header with fallback disabled. Chat requests use eight output tokens;
System One requests use a small classification. Valid responses identify a
generation and contain a completed inference result; targeted responses must
also acknowledge the deployment. Each phase has a ten-second request deadline
and no retries. Canary and draining replicas are excluded from targeted probes;
rollout qualification still uses its separate SDK checks.

Prometheus scrapes workers and evaluates availability rules every five seconds.
An available model without successful routed inference for fifteen seconds alerts
after another minute. Targeted deployment failures alert after seventy-five
seconds without success, sustained for one minute. Stopped monitoring alerts
separately. Alertmanager waits
five seconds before notifying and groups notifications by model and deployment.
Incident.io then groups all occurrences of the same alert type in a fixed
30-minute window, regardless of deployment. This probes
the public serving path from EKS; it does not provide an independent external
monitoring vantage point or replace customer request availability measurements.

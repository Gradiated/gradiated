"""`gradctl usage dead-letters`: list, move and replay generation stream entries the worker dead-lettered.

The usage worker moves a generation stream entry it can never read (missing or garbled fields, properties
that are not JSON, an ID outside every settlement slot) to `generation-settled-dead:{settlement-0}`, with
`dead_letter_source_id` and `dead_letter_reason` added. Each one is a generation that is not billed until it
is replayed. Schema rejections are never dead-lettered: they stall the stream instead, until a worker that
accepts the event runs. When no worker build ever will (a gateway bug), `move` claims the stalled entry for
the `gradctl` consumer and runs the worker's own dead-letter script on it, with reason `EMOVED_BY_OPERATOR`
and the operator's note in `dead_letter_note`; a moved entry is no longer pending, so moving it again does
nothing. `move` moves only an entry the running worker's parser rejects with a stall reason
(EINVALID_GENERATION_EVENT or EUNEXPECTED_STREAM_FIELD): it reads each entry and checks it with the parser in
the pod right before the atomic claim. An entry that parses fine is not stalled by its content (a ClickHouse
or Valkey failure is retried and also raises its delivery count), and a mistyped ID for it would both bill
and dead-letter the generation. It also refuses an entry delivered only once, which a worker may be
ingesting right now; the claim checks the delivery count again in the same script. Replay a moved entry once
a worker accepts it, or repair it with `--properties-file`.

Production Valkey is an ElastiCache Serverless cache that only the cluster reaches, with IAM authentication.
These commands run a short Node program inside a running worker pod (`kubectl exec deploy/worker`), which
connects with the worker's own client, role and environment:

  kubectl -n gradiated exec -i deploy/worker -c worker -- node --input-type=module -e <program>

The program reads one JSON request on stdin, runs its Valkey commands in order, stops at the first error and
prints the replies as JSON. Replay is one Lua script per entry: it re-adds the original fields to the
generation stream with a new ID (so the entry settles in the current slot), and deletes the dead-letter entry
only after that add succeeded. A replayed entry is gone from the dead-letter stream, so replaying it again
does nothing.

A new ID repairs only an entry dead-lettered for its ID (EINVALID_STREAM_ID, EINVALID_SETTLEMENT_SLOT); an
entry an operator moved (EMOVED_BY_OPERATOR) is re-added as it is once a worker accepts it. Any other entry
is re-added only with `--properties-file`, which replaces its properties. Before any add, the same
program checks each entry it would re-add with the worker's own parser (`parseGenerationStreamEntry` from the
worker build in the pod), and replay refuses an entry that the running worker would reject, so a replay never
dead-letters or stalls the entry again. The check returns only error codes and property paths.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any, Protocol

from .core import CliError, Context, DependencyMissing, Meta, Result, UsageError, group, leaf

STREAM = 'generation-settled:{settlement-0}'
GROUP = 'clickhouse-generation-ingest-v1'
MOVE_CONSUMER = 'gradctl'
MOVE_REASON = 'EMOVED_BY_OPERATOR'
NAMESPACE = 'gradiated'
DEPLOYMENT = 'worker'
WORKER_DIR = '/app/services/worker'
PAGE = 100
DEAD_LETTER_FIELDS = ('dead_letter_source_id', 'dead_letter_reason', 'dead_letter_note')
# Reasons replay retries without repair: a new stream ID fixes the first two (the fields were fine, the ID
# mapped to no settlement slot); a moved entry was well-formed and a newer worker may accept it. The worker's
# parser checks each one before it is re-added.
REPLAYABLE = ('EINVALID_STREAM_ID', 'EINVALID_SETTLEMENT_SLOT', MOVE_REASON)
# The worker's stallReasons (product/services/worker/src/generation-dead-letter.ts): the only parser
# rejections that leave an entry pending. `move` moves only entries the parser rejects with one of these.
STALL_REASONS = ('EINVALID_GENERATION_EVENT', 'EUNEXPECTED_STREAM_FIELD')

# The worker's deadLetterScript (product/services/worker/src/generation-dead-letter.ts), verbatim; a test
# compares the two. KEYS[1] generation stream, KEYS[2] dead-letter stream, ARGV[1] group, ARGV[2] consumer,
# ARGV[3] entry ID, ARGV[4] reason, ARGV[5] optional note. Returns 1 only if it moved the entry.
DEAD_LETTER_SCRIPT = """
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[3], ARGV[3], 1)
if #pending == 0 or pending[1][2] ~= ARGV[2] then return 0 end
local entries = redis.call('XRANGE', KEYS[1], ARGV[3], ARGV[3])
if #entries == 0 then return 0 end
local fields = entries[1][2]
table.insert(fields, 'dead_letter_source_id')
table.insert(fields, ARGV[3])
table.insert(fields, 'dead_letter_reason')
table.insert(fields, ARGV[4])
if ARGV[5] then
  table.insert(fields, 'dead_letter_note')
  table.insert(fields, ARGV[5])
end
redis.call('XADD', KEYS[2], '*', unpack(fields))
redis.call('XACK', KEYS[1], ARGV[1], ARGV[3])
redis.call('XDEL', KEYS[1], ARGV[3])
return 1"""

# The worker's operatorClaimScript, verbatim; a test compares the two. KEYS[1] generation stream, ARGV[1] group,
# ARGV[2] consumer, ARGV[3] entry ID. Claims the entry only if it was delivered more than once; returns
# {claimed (0 or 1), delivery count (0 if not pending)}.
CLAIM_SCRIPT = """
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[3], ARGV[3], 1)
if #pending == 0 then return {0, 0} end
local deliveries = pending[1][4]
if deliveries <= 1 then return {0, deliveries} end
redis.call('XCLAIM', KEYS[1], ARGV[1], ARGV[2], 0, ARGV[3], 'JUSTID')
return {1, deliveries}"""

# KEYS[1] dead-letter stream, KEYS[2] generation stream, ARGV[1] dead-letter entry ID, ARGV[2] optional
# replacement properties document. Both keys share the hash tag, so the script runs on one Valkey Cluster slot.
REPLAY_SCRIPT = """
local entries = redis.call('XRANGE', KEYS[1], ARGV[1], ARGV[1])
if #entries == 0 then return false end
local fields = entries[1][2]
local kept = {}
local replaced = false
for i = 1, #fields, 2 do
  local name = fields[i]
  if name ~= 'dead_letter_source_id' and name ~= 'dead_letter_reason' and name ~= 'dead_letter_note' then
    table.insert(kept, name)
    if name == 'properties' and ARGV[2] then
      table.insert(kept, ARGV[2])
      replaced = true
    else
      table.insert(kept, fields[i + 1])
    end
  end
end
if ARGV[2] and not replaced then
  table.insert(kept, 'properties')
  table.insert(kept, ARGV[2])
end
local id = redis.call('XADD', KEYS[2], '*', unpack(kept))
redis.call('XDEL', KEYS[1], ARGV[1])
return id
"""

# Runs in the worker pod. Imports the worker's own Valkey client so it signs in the same way, and the worker's
# own parser to check entries before they are re-added. A check returns the error code and the paths of the
# failing properties only: parser messages can quote the properties, which hold customer billing details.
NODE_PROGRAM = """
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const workerModule = async (path) => import(pathToFileURL(path).href);

const rejection = (failure) => ({
  code: typeof failure?.code === "string" ? failure.code : "EUNKNOWN",
  issues: (failure?.cause?.issues ?? []).map(
    (issue) => `${(issue.path ?? []).map(String).join(".") || "(root)"}: ${issue.code}`,
  ),
});

const validate = async (messages) => {
  const { parseGenerationStreamEntry } = await workerModule(
    `${request.workerDir}/dist/generation-stream-entry.js`,
  );
  return messages.map((message, index) => {
    try {
      parseGenerationStreamEntry({ id: request.ids?.[index] ?? `${Date.now()}-0`, message });
      return null;
    } catch (failure) {
      return rejection(failure);
    }
  });
};

const run = async (commands) => {
  const require = createRequire(`${request.workerDir}/package.json`);
  const { createValkeyClient } = await workerModule(require.resolve("@gradiated/valkey"));
  const client = createValkeyClient(process.env);
  client.on("error", () => undefined);
  await client.connect();
  const replies = [];
  let error = null;
  try {
    for (const command of commands) {
      replies.push(await client.sendCommand(command.map(String)));
    }
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  }
  await client.close();
  return { replies, error };
};

process.stdout.write(JSON.stringify(
  request.validate ? { validation: await validate(request.validate) } : await run(request.commands),
));
"""


def dead_letter_key(stream: str) -> str:
    """The dead-letter stream the worker derives from its stream key (deadLetterStreamKey in the worker)."""
    if '{' not in stream and '}' not in stream:
        return f'{{{stream}}}-dead'
    opening = stream.find('{')
    closing = stream.find('}', opening + 1) if opening != -1 else -1
    if closing <= opening + 1:
        raise UsageError('the stream key has an empty or unclosed hash tag')
    base = stream[:opening].removesuffix(':')
    return f'{base}-dead{stream[len(base):]}'


class Valkey(Protocol):
    def call(self, commands: list[list[str]]) -> tuple[list[Any], str | None]:
        """Run commands in order, stopping at the first error; return the replies so far and that error."""

    def validate(self, messages: list[dict[str, str]],
                 ids: list[str] | None = None) -> list[dict[str, Any] | None]:
        """Check stream fields with the worker's parser, under `ids` or else a new ID; None, or the code and
        failing paths."""


class WorkerPodValkey:
    """Valkey as the worker sees it, through `kubectl exec` into a worker pod."""

    def __init__(self, context: str | None, namespace: str, deployment: str, worker_dir: str):
        self.context, self.namespace, self.deployment, self.worker_dir = context, namespace, deployment, worker_dir

    def call(self, commands: list[list[str]]) -> tuple[list[Any], str | None]:
        body = self.run({'commands': commands})
        return body['replies'], body['error']

    def validate(self, messages: list[dict[str, str]],
                 ids: list[str] | None = None) -> list[dict[str, Any] | None]:
        return self.run({'validate': messages, **({'ids': ids} if ids is not None else {})})['validation']

    def run(self, request: dict[str, Any]) -> dict[str, Any]:
        if not shutil.which('kubectl'):
            raise DependencyMissing('kubectl', 'install it with `mise install` and configure the EKS context')
        argv = ['kubectl', '--request-timeout=30s', *(['--context', self.context] if self.context else []),
                '-n', self.namespace, 'exec', '-i', f'deploy/{self.deployment}', '-c', 'worker', '--',
                'node', '--input-type=module', '-e', NODE_PROGRAM]
        result = subprocess.run(argv, input=json.dumps({'workerDir': self.worker_dir, **request}),
                                capture_output=True, text=True, timeout=300)
        if result.returncode != 0:
            raise CliError(f'kubectl exec into deploy/{self.deployment} failed: {result.stderr.strip()[-500:]}')
        try:
            return json.loads(result.stdout)
        except json.JSONDecodeError:
            raise CliError('the worker pod returned no JSON reply') from None


def call(valkey: Valkey, commands: list[list[str]]) -> list[Any]:
    replies, error = valkey.call(commands)
    if error:
        # Earlier replies can hold raw stream entries (private generation properties): report only how far it got.
        raise CliError(f'Valkey refused {commands[len(replies)][0]}: {error}', data={'completed_commands': len(replies)})
    return replies


def fields_of(flat: list[str]) -> dict[str, str]:
    return dict(zip(flat[0::2], flat[1::2]))


def summary(entry_id: str, flat: list[str]) -> dict[str, Any]:
    """An entry without its properties document, which holds the customer's billing details."""
    fields = fields_of(flat)
    entry = {'id': entry_id, 'reason': fields.get('dead_letter_reason'),
             'source_id': fields.get('dead_letter_source_id'), 'generation_id': fields.get('generation_id'),
             'fields': sorted(name for name in fields if name not in DEAD_LETTER_FIELDS)}
    if 'dead_letter_note' in fields:
        entry['note'] = fields['dead_letter_note']
    return entry


def list_entries(valkey: Valkey, stream: str, limit: int) -> dict[str, Any]:
    key = dead_letter_key(stream)
    length, entries = call(valkey, [['XLEN', key], ['XRANGE', key, '-', '+', 'COUNT', str(limit)]])
    return {'stream': key, 'length': length,
            'entries': [summary(entry_id, flat) for entry_id, flat in entries]}


def entries_to_replay(valkey: Valkey, key: str, ids: list[str] | None) -> list[tuple[dict[str, Any], list[str]]]:
    """Each selected entry's summary with its raw fields, which never leave this module."""
    if ids is not None:
        found = call(valkey, [['XRANGE', key, entry_id, entry_id] for entry_id in ids])
        return [(summary(page[0][0], page[0][1]), page[0][1]) if page else ({'id': entry_id, 'missing': True}, [])
                for entry_id, page in zip(ids, found)]
    selected: list[tuple[dict[str, Any], list[str]]] = []
    start = '-'
    while True:
        (page,) = call(valkey, [['XRANGE', key, start, '+', 'COUNT', str(PAGE)]])
        selected.extend((summary(entry_id, flat), flat) for entry_id, flat in page)
        if len(page) < PAGE:
            return selected
        start = f'({page[-1][0]}'


def replayed_fields(flat: list[str], properties: str | None) -> dict[str, str]:
    """The stream fields REPLAY_SCRIPT re-adds for a dead-letter entry."""
    fields = {name: value for name, value in fields_of(flat).items() if name not in DEAD_LETTER_FIELDS}
    if properties is not None:
        fields['properties'] = properties
    return fields


def read_properties(path: str) -> str:
    """A replacement properties document: a JSON object, sent compact as the gateway writes it."""
    try:
        document = json.loads(Path(path).read_text(encoding='utf-8'))
    except OSError as error:
        raise UsageError(f'cannot read --properties-file: {error.strerror or error}') from None
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise UsageError('--properties-file is not JSON') from None
    if not isinstance(document, dict):
        raise UsageError('--properties-file must hold a JSON object')
    return json.dumps(document, separators=(',', ':'), ensure_ascii=False)


def refuse(entries: list[dict[str, Any]], data: dict[str, Any]) -> None:
    if any('refused' in entry for entry in entries):
        listed = ', '.join(f"{entry['id']} ({entry['refused']})" for entry in entries if 'refused' in entry)
        raise CliError(f'refusing to replay entries the worker would reject again: {listed}', code='refused',
                       exit_code=2, data=data,
                       hint='a new ID repairs only EINVALID_STREAM_ID and EINVALID_SETTLEMENT_SLOT, and a moved '
                            'entry needs a worker that accepts it; repair any other entry with --id <id> '
                            '--properties-file <json object>')


def replay(valkey: Valkey, stream: str, ids: list[str] | None, apply: bool,
           properties: str | None = None) -> dict[str, Any]:
    """Re-add dead-lettered entries the running worker accepts, then delete them from the dead-letter stream.

    With `ids`, an entry the worker would reject refuses the whole command before anything is re-added; with
    every entry (`ids` None), such entries are skipped and reported. `properties`, for one ID, replaces the
    entry's properties document.
    """
    if properties is not None and (ids is None or len(ids) != 1):
        raise UsageError('--properties-file repairs exactly one entry; pass one --id')
    key = dead_letter_key(stream)
    selected = entries_to_replay(valkey, key, ids)
    data = {'stream': stream, 'dead_letter_stream': key, 'applied': apply, 'selected': len(selected),
            'replayed': 0, 'refused': 0, 'entries': [entry for entry, _ in selected]}
    for entry, _ in selected:
        if properties is not None and not entry.get('missing'):
            entry['properties_replaced'] = True
        elif not entry.get('missing') and entry['reason'] not in REPLAYABLE:
            entry['refused'] = f"{entry['reason'] or 'no reason'}: a new ID does not repair it"
    checked = [(entry, flat) for entry, flat in selected if not entry.get('missing') and 'refused' not in entry]
    if ids is not None:
        refuse(data['entries'], data)
    if checked:
        for (entry, _), rejection in zip(checked, valkey.validate(
                [replayed_fields(flat, properties) for _, flat in checked])):
            if rejection:
                entry['refused'] = f"the worker rejects it: {rejection['code']}"
                entry['rejection'] = rejection
    if ids is not None:
        refuse(data['entries'], data)
    data['refused'] = sum('refused' in entry for entry in data['entries'])
    for entry in data['entries']:
        if entry.get('missing') or 'refused' in entry or not apply:
            continue
        repair = [] if properties is None else [properties]
        (new_id,) = call(valkey, [['EVAL', REPLAY_SCRIPT, '2', key, stream, entry['id'], *repair]])
        entry['replayed_as'] = new_id
        if new_id is None:
            entry['missing'] = True
        else:
            data['replayed'] += 1
    return data


def unique(ids: list[str]) -> list[str]:
    return list(dict.fromkeys(ids))


def pending_entries(valkey: Valkey, stream: str, group: str,
                    ids: list[str]) -> tuple[list[dict[str, Any]], dict[str, dict[str, str]]]:
    """Each ID with its pending record and field names (no properties), `pending: False` if not pending; and
    the raw fields by ID, which never leave this module."""
    replies = call(valkey, [command for entry_id in ids for command in (
        ['XPENDING', stream, group, entry_id, entry_id, '1'], ['XRANGE', stream, entry_id, entry_id])])
    entries, raw = [], {}
    for entry_id, pending, found in zip(ids, replies[0::2], replies[1::2]):
        entry: dict[str, Any] = {'id': entry_id, 'pending': bool(pending)}
        if pending:
            _, consumer, idle, deliveries = pending[0]
            entry.update(consumer=consumer, idle_ms=int(idle), deliveries=int(deliveries))
        if found:
            fields = raw[entry_id] = fields_of(found[0][1])
            entry.update(generation_id=fields.get('generation_id'), fields=sorted(fields))
        else:
            entry['in_stream'] = False
        entries.append(entry)
    return entries, raw


def stall_check(valkey: Valkey, entries: list[dict[str, Any]], raw: dict[str, dict[str, str]]) -> None:
    """Check each entry with the running worker's parser under its own ID; refuse unless it stalls."""
    rejections = valkey.validate([raw[entry['id']] for entry in entries], [entry['id'] for entry in entries])
    for entry, rejection in zip(entries, rejections):
        if rejection is None:
            entry['refused'] = ('parses fine: a valid entry is not stalled by its content (a storage error is '
                                'retried); not moving it')
            continue
        entry['rejection'] = rejection
        if rejection['code'] not in STALL_REASONS:
            entry['refused'] = (f"the worker rejects it with {rejection['code']}, not a stall reason; the worker "
                                'dead-letters such an entry itself')
    refused = [entry for entry in entries if 'refused' in entry]
    if refused:
        raise CliError('refusing to move entries the worker does not stall on: '
                       + ', '.join(f"{entry['id']} ({entry['refused']})" for entry in refused),
                       code='not_stalled', exit_code=2, data={'entries': entries},
                       hint='move only an entry a generation_entry_stalled log names with '
                            'EINVALID_GENERATION_EVENT or EUNEXPECTED_STREAM_FIELD')


def moved_by_source(valkey: Valkey, key: str, ids: list[str]) -> dict[str, dict[str, Any]]:
    """Dead-letter entries whose source is one of `ids`, by source ID."""
    wanted = set(ids)
    return {entry['source_id']: entry for entry, _ in entries_to_replay(valkey, key, None)
            if entry['source_id'] in wanted}


def move(valkey: Valkey, stream: str, group: str, ids: list[str], note: str, apply: bool) -> dict[str, Any]:
    """Dead-letter stalled entries that no worker build will accept, as the worker dead-letters its own.

    Every ID must be pending in the group, delivered more than once, and rejected by the running worker's parser
    with a stall reason (or already moved, which is a no-op) before anything moves. An entry delivered once may
    be in a worker's ClickHouse insert right now; one the parser accepts is not stalled by its content (a
    storage failure also raises its delivery count), so a mistyped ID would bill and dead-letter it. The parser
    check reads each entry right before the claims. Each entry is claimed for the `gradctl` consumer by
    CLAIM_SCRIPT, which checks the delivery count again in the same step, and moved by the worker's script,
    which moves it only while `gradctl` still owns it, so a worker that ingests or reclaims it first wins and
    nothing is duplicated.
    """
    note = note.strip()
    if not note:
        raise UsageError('--reason needs the text to record with the entry')
    key = dead_letter_key(stream)
    ids = unique(ids)
    entries, raw = pending_entries(valkey, stream, group, ids)
    absent = [entry['id'] for entry in entries if not entry['pending']]
    moved = moved_by_source(valkey, key, absent) if absent else {}
    for entry in entries:
        if not entry['pending'] and entry['id'] in moved:
            entry.update(status='already_moved', dead_letter_id=moved[entry['id']]['id'])
    refused = [entry for entry in entries
               if 'status' not in entry and (not entry['pending'] or entry.get('in_stream') is False)]
    if refused:
        raise CliError('refusing to move entries that are not pending in the group with their stream entry: '
                       + ', '.join(entry['id'] for entry in refused),
                       code='not_pending', exit_code=2, data={'entries': entries},
                       hint='check the ID in the generation_entry_stalled log; a pending ID whose entry '
                            'left the stream is released by the worker on its next pass')
    fresh = [entry for entry in entries if 'status' not in entry and entry['deliveries'] <= 1]
    if fresh:
        raise CliError('refusing to move entries that are not stalled: '
                       + ', '.join(f"{entry['id']} (delivered once; a worker may be ingesting it now)"
                                   for entry in fresh),
                       code='not_stalled', exit_code=2, data={'entries': entries},
                       hint='a stalled entry is delivered again on every worker pass; check the ID in the '
                            'generation_entry_stalled log, or wait for the next pass and rerun')
    to_move = [entry for entry in entries if 'status' not in entry]
    if to_move:
        stall_check(valkey, to_move, raw)
    for entry in entries:
        if 'status' in entry:
            continue
        if not apply:
            entry['status'] = 'would_move'
            continue
        ((claimed, _),) = call(valkey, [['EVAL', CLAIM_SCRIPT, '1', stream, group, MOVE_CONSUMER, entry['id']]])
        if int(claimed) != 1:
            entry['status'] = 'not_moved'
            continue
        result, latest = call(valkey, [
            ['EVAL', DEAD_LETTER_SCRIPT, '2', stream, key, group, MOVE_CONSUMER, entry['id'], MOVE_REASON, note],
            ['XREVRANGE', key, '+', '-', 'COUNT', '1']])
        if int(result) != 1:
            entry['status'] = 'not_moved'
            continue
        entry['status'] = 'moved'
        if latest and fields_of(latest[0][1]).get('dead_letter_source_id') == entry['id']:
            entry['dead_letter_id'] = latest[0][0]
    count = sum(entry['status'] == 'moved' for entry in entries)
    return {'stream': stream, 'dead_letter_stream': key, 'group': group, 'applied': apply,
            'reason': MOVE_REASON, 'note': note, 'selected': len(entries), 'moved': count, 'entries': entries}


def connection(args) -> Valkey:
    return WorkerPodValkey(args.context, args.namespace, args.deployment, args.worker_dir)


def describe(entry: dict[str, Any]) -> str:
    if entry.get('missing'):
        return f"{entry['id']}  not in the dead-letter stream (already replayed or deleted)"
    line = f"{entry['id']}  {entry['reason'] or '-'}  source {entry['source_id'] or '-'}  " \
           f"generation {entry['generation_id'] or '-'}"
    if entry.get('note'):
        line += f"  note {entry['note']!r}"
    if entry.get('properties_replaced'):
        line += '  properties from --properties-file'
    if entry.get('refused'):
        issues = ', '.join(entry.get('rejection', {}).get('issues', []))
        line += f"  refused: {entry['refused']}" + (f' ({issues})' if issues else '')
    return f"{line}  -> {entry['replayed_as']}" if entry.get('replayed_as') else line

def describe_move(entry: dict[str, Any]) -> str:
    line = f"{entry['id']}  {entry['status'].replace('_', ' ')}"
    if entry['status'] == 'not_moved':
        line += ' (no longer pending for gradctl: ingested or reclaimed meanwhile; rerun to check)'
    if entry.get('dead_letter_id'):
        line += f"  -> {entry['dead_letter_id']}"
    if entry['pending']:
        line += f"  pending for {entry['consumer']}, idle {entry['idle_ms']} ms, " \
                f"{entry['deliveries']} deliveries, generation {entry.get('generation_id') or '-'}"
    if entry.get('rejection'):
        issues = ', '.join(entry['rejection']['issues'])
        line += f"  worker rejects it: {entry['rejection']['code']}" + (f' ({issues})' if issues else '')
    return line




def list_command(ctx: Context) -> Result:
    data = list_entries(connection(ctx.args), ctx.args.stream, ctx.args.limit)
    lines = [f"{data['stream']}: {data['length']} entries", *map(describe, data['entries'])]
    return Result(data=data, text='\n'.join(lines))


def replay_command(ctx: Context) -> Result:
    args = ctx.args
    if bool(args.id) == args.all:
        raise UsageError('pass --id (repeatable) or --all')
    properties = read_properties(args.properties_file) if args.properties_file else None
    data = replay(connection(args), args.stream, args.id or None, args.apply, properties)
    ready = sum(not entry.get('missing') and 'refused' not in entry for entry in data['entries'])
    head = (f"replayed {data['replayed']} of {data['selected']} entries into {data['stream']}" if args.apply else
            f"would replay {ready} of {data['selected']} entries into {data['stream']}; rerun with --apply")
    if data['refused']:
        head += f"; skipped {data['refused']} the worker would reject (repair each with --id and --properties-file)"
    skipped = bool(data['refused'])
    return Result(data=data, text='\n'.join([head, *map(describe, data['entries'])]), ok=not skipped,
                  exit_code=1 if skipped else 0, error='skipped entries the worker would reject' if skipped else None,
                  error_code='refused')


def move_command(ctx: Context) -> Result:
    args = ctx.args
    if not args.id:
        raise UsageError('pass --id (repeatable) with the pending generation stream entry IDs')
    data = move(connection(args), args.stream, args.group, args.id, args.reason, args.apply)
    head = (f"moved {data['moved']} of {data['selected']} entries to {data['dead_letter_stream']}" if args.apply
            else f"would move {sum(e['status'] == 'would_move' for e in data['entries'])} of {data['selected']} "
                 f"entries to {data['dead_letter_stream']}; rerun with --apply")
    missed = any(entry['status'] == 'not_moved' for entry in data['entries'])
    return Result(data=data, text='\n'.join([head, *map(describe_move, data['entries'])]), ok=not missed,
                  exit_code=1 if missed else 0, error='an entry was no longer pending for gradctl' if missed else None,
                  error_code='not_moved')


def register(commands, common) -> None:
    usage = group(commands, 'usage', 'Usage billing pipeline operations')
    sub = group(usage, 'dead-letters', 'Generation stream entries the usage worker dead-lettered')
    needs = ('kubectl',)

    def target(parser):
        parser.add_argument('--stream', default=STREAM,
                            help='generation stream key; the dead-letter stream key derives from it')
        parser.add_argument('--context', default=None, help='kubectl context; default: the current one')
        parser.add_argument('--namespace', default=NAMESPACE)
        parser.add_argument('--deployment', default=DEPLOYMENT, help='worker deployment to exec into')
        parser.add_argument('--worker-dir', default=WORKER_DIR, help='worker package directory in the image')

    parser = leaf(sub, 'list', list_command, Meta(
        'List dead-lettered generation entries (no properties) and the stream length', requires=needs), common)
    target(parser)
    parser.add_argument('--limit', type=int, default=PAGE, help='entries to show, oldest first')
    parser = leaf(sub, 'replay', replay_command, Meta(
        'Re-add dead-lettered entries the worker accepts (optionally with repaired properties), then delete '
        'them; previews unless --apply',
        effects='write', requires=needs), common)
    target(parser)
    parser.add_argument('--id', action='append', default=[], help='dead-letter entry ID; repeatable')
    parser.add_argument('--all', action='store_true',
                        help='every entry in the dead-letter stream; skips entries the worker would reject')
    parser.add_argument('--properties-file', default=None,
                        help='JSON object that replaces the properties of the one --id entry; the worker\'s '
                             'parser checks the result before it is re-added')
    parser.add_argument('--apply', action='store_true', help='replay; without it, only show what would be replayed')
    parser = leaf(sub, 'move', move_command, Meta(
        'Dead-letter stalled generation stream entries no worker build will accept, with the worker\'s own '
        'script; moves only entries the running worker\'s parser rejects with a stall reason, checked right '
        'before the atomic claim; previews unless --apply', effects='write', requires=needs), common)
    target(parser)
    parser.add_argument('--group', default=GROUP, help='the usage worker\'s consumer group')
    parser.add_argument('--id', action='append', default=[],
                        help='stalled generation stream entry ID (pending, delivered more than once, rejected '
                             'by the worker\'s parser with EINVALID_GENERATION_EVENT or '
                             'EUNEXPECTED_STREAM_FIELD); repeatable')
    parser.add_argument('--reason', required=True, help='why no worker will accept it; recorded as dead_letter_note')
    parser.add_argument('--apply', action='store_true', help='move; without it, only show what would be moved')

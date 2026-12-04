"""`gradctl usage dead-letters`: list and replay generation stream entries the worker dead-lettered.

The usage worker moves a generation stream entry it can never read (missing or garbled fields, properties
that are not JSON, an ID outside every settlement slot) to `generation-settled-dead:{settlement-0}`, with
`dead_letter_source_id` and `dead_letter_reason` added. Each one is a generation that is not billed until it
is replayed. Schema rejections are never dead-lettered: they stall the stream instead.

Production Valkey is an ElastiCache Serverless cache that only the cluster reaches, with IAM authentication.
These commands run a short Node program inside a running worker pod (`kubectl exec deploy/worker`), which
connects with the worker's own client, role and environment:

  kubectl -n gradiated exec -i deploy/worker -c worker -- node --input-type=module -e <program>

The program reads one JSON request on stdin, runs its Valkey commands in order, stops at the first error and
prints the replies as JSON. Replay is one Lua script per entry: it re-adds the original fields to the
generation stream with a new ID (so the entry settles in the current slot), and deletes the dead-letter entry
only after that add succeeded. A replayed entry is gone from the dead-letter stream, so replaying it again
does nothing.

A new ID repairs only an entry dead-lettered for its ID (EINVALID_STREAM_ID, EINVALID_SETTLEMENT_SLOT). Any
other entry is re-added only with `--properties-file`, which replaces its properties. Before any add, the same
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
NAMESPACE = 'gradiated'
DEPLOYMENT = 'worker'
WORKER_DIR = '/app/services/worker'
PAGE = 100
DEAD_LETTER_FIELDS = ('dead_letter_source_id', 'dead_letter_reason')
# Reasons a new stream ID repairs: the fields were fine, the ID mapped to no settlement slot.
NEW_ID_REPAIRS = ('EINVALID_STREAM_ID', 'EINVALID_SETTLEMENT_SLOT')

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
  if name ~= 'dead_letter_source_id' and name ~= 'dead_letter_reason' then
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
  return messages.map((message) => {
    try {
      parseGenerationStreamEntry({ id: `${Date.now()}-0`, message });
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

    def validate(self, messages: list[dict[str, str]]) -> list[dict[str, Any] | None]:
        """Check stream fields with the worker's parser under a new ID; None, or the code and failing paths."""


class WorkerPodValkey:
    """Valkey as the worker sees it, through `kubectl exec` into a worker pod."""

    def __init__(self, context: str | None, namespace: str, deployment: str, worker_dir: str):
        self.context, self.namespace, self.deployment, self.worker_dir = context, namespace, deployment, worker_dir

    def call(self, commands: list[list[str]]) -> tuple[list[Any], str | None]:
        body = self.run({'commands': commands})
        return body['replies'], body['error']

    def validate(self, messages: list[dict[str, str]]) -> list[dict[str, Any] | None]:
        return self.run({'validate': messages})['validation']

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
        raise CliError(f'Valkey refused {commands[len(replies)][0]}: {error}', data={'replies': replies})
    return replies


def fields_of(flat: list[str]) -> dict[str, str]:
    return dict(zip(flat[0::2], flat[1::2]))


def summary(entry_id: str, flat: list[str]) -> dict[str, Any]:
    """An entry without its properties document, which holds the customer's billing details."""
    fields = fields_of(flat)
    return {'id': entry_id, 'reason': fields.get('dead_letter_reason'),
            'source_id': fields.get('dead_letter_source_id'), 'generation_id': fields.get('generation_id'),
            'fields': sorted(name for name in fields if name not in DEAD_LETTER_FIELDS)}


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
                       hint='a new ID repairs only EINVALID_STREAM_ID and EINVALID_SETTLEMENT_SLOT; repair any '
                            'other entry with --id <id> --properties-file <json object>')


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
        elif not entry.get('missing') and entry['reason'] not in NEW_ID_REPAIRS:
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


def connection(args) -> Valkey:
    return WorkerPodValkey(args.context, args.namespace, args.deployment, args.worker_dir)


def describe(entry: dict[str, Any]) -> str:
    if entry.get('missing'):
        return f"{entry['id']}  not in the dead-letter stream (already replayed or deleted)"
    line = f"{entry['id']}  {entry['reason'] or '-'}  source {entry['source_id'] or '-'}  " \
           f"generation {entry['generation_id'] or '-'}"
    if entry.get('properties_replaced'):
        line += '  properties from --properties-file'
    if entry.get('refused'):
        issues = ', '.join(entry.get('rejection', {}).get('issues', []))
        line += f"  refused: {entry['refused']}" + (f' ({issues})' if issues else '')
    return f"{line}  -> {entry['replayed_as']}" if entry.get('replayed_as') else line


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

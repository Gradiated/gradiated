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
"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, Protocol

from .core import CliError, Context, DependencyMissing, Meta, Result, UsageError, group, leaf

STREAM = 'generation-settled:{settlement-0}'
NAMESPACE = 'gradiated'
DEPLOYMENT = 'worker'
WORKER_DIR = '/app/services/worker'
PAGE = 100
DEAD_LETTER_FIELDS = ('dead_letter_source_id', 'dead_letter_reason')

# KEYS[1] dead-letter stream, KEYS[2] generation stream, ARGV[1] dead-letter entry ID.
# Both keys share the hash tag, so the script runs on one Valkey Cluster slot.
REPLAY_SCRIPT = """
local entries = redis.call('XRANGE', KEYS[1], ARGV[1], ARGV[1])
if #entries == 0 then return false end
local fields = entries[1][2]
local kept = {}
for i = 1, #fields, 2 do
  if fields[i] ~= 'dead_letter_source_id' and fields[i] ~= 'dead_letter_reason' then
    table.insert(kept, fields[i])
    table.insert(kept, fields[i + 1])
  end
end
local id = redis.call('XADD', KEYS[2], '*', unpack(kept))
redis.call('XDEL', KEYS[1], ARGV[1])
return id
"""

# Runs in the worker pod. Imports the worker's own Valkey client so it signs in the same way.
NODE_PROGRAM = """
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const require = createRequire(`${request.workerDir}/package.json`);
const { createValkeyClient } = await import(
  pathToFileURL(require.resolve("@gradiated/valkey")).href
);
const client = createValkeyClient(process.env);
client.on("error", () => undefined);
await client.connect();
const replies = [];
let error = null;
try {
  for (const command of request.commands) {
    replies.push(await client.sendCommand(command.map(String)));
  }
} catch (failure) {
  error = failure instanceof Error ? failure.message : String(failure);
}
await client.close();
process.stdout.write(JSON.stringify({ replies, error }));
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


class WorkerPodValkey:
    """Valkey as the worker sees it, through `kubectl exec` into a worker pod."""

    def __init__(self, context: str | None, namespace: str, deployment: str, worker_dir: str):
        self.context, self.namespace, self.deployment, self.worker_dir = context, namespace, deployment, worker_dir

    def call(self, commands: list[list[str]]) -> tuple[list[Any], str | None]:
        if not shutil.which('kubectl'):
            raise DependencyMissing('kubectl', 'install it with `mise install` and configure the EKS context')
        argv = ['kubectl', '--request-timeout=30s', *(['--context', self.context] if self.context else []),
                '-n', self.namespace, 'exec', '-i', f'deploy/{self.deployment}', '-c', 'worker', '--',
                'node', '--input-type=module', '-e', NODE_PROGRAM]
        request = json.dumps({'workerDir': self.worker_dir, 'commands': commands})
        result = subprocess.run(argv, input=request, capture_output=True, text=True, timeout=300)
        if result.returncode != 0:
            raise CliError(f'kubectl exec into deploy/{self.deployment} failed: {result.stderr.strip()[-500:]}')
        try:
            body = json.loads(result.stdout)
        except json.JSONDecodeError:
            raise CliError('the worker pod returned no JSON reply') from None
        return body['replies'], body['error']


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


def read_page(valkey: Valkey, key: str, start: str, count: int) -> list[dict[str, Any]]:
    (entries,) = call(valkey, [['XRANGE', key, start, '+', 'COUNT', str(count)]])
    return [summary(entry_id, flat) for entry_id, flat in entries]


def list_entries(valkey: Valkey, stream: str, limit: int) -> dict[str, Any]:
    key = dead_letter_key(stream)
    length, entries = call(valkey, [['XLEN', key], ['XRANGE', key, '-', '+', 'COUNT', str(limit)]])
    return {'stream': key, 'length': length,
            'entries': [summary(entry_id, flat) for entry_id, flat in entries]}


def entries_to_replay(valkey: Valkey, key: str, ids: list[str] | None) -> list[dict[str, Any]]:
    if ids is not None:
        found = call(valkey, [['XRANGE', key, entry_id, entry_id] for entry_id in ids])
        return [summary(page[0][0], page[0][1]) if page else {'id': entry_id, 'missing': True}
                for entry_id, page in zip(ids, found)]
    selected: list[dict[str, Any]] = []
    start = '-'
    while True:
        page = read_page(valkey, key, start, PAGE)
        selected.extend(page)
        if len(page) < PAGE:
            return selected
        start = f'({page[-1]["id"]}'


def replay(valkey: Valkey, stream: str, ids: list[str] | None, apply: bool) -> dict[str, Any]:
    key = dead_letter_key(stream)
    selected = entries_to_replay(valkey, key, ids)
    replayed = []
    for entry in selected:
        if entry.get('missing') or not apply:
            continue
        (new_id,) = call(valkey, [['EVAL', REPLAY_SCRIPT, '2', key, stream, entry['id']]])
        entry['replayed_as'] = new_id
        if new_id is None:
            entry['missing'] = True
        else:
            replayed.append(entry)
    return {'stream': stream, 'dead_letter_stream': key, 'applied': apply, 'selected': len(selected),
            'replayed': len(replayed), 'entries': selected}


def connection(args) -> Valkey:
    return WorkerPodValkey(args.context, args.namespace, args.deployment, args.worker_dir)


def describe(entry: dict[str, Any]) -> str:
    if entry.get('missing'):
        return f"{entry['id']}  not in the dead-letter stream (already replayed or deleted)"
    line = f"{entry['id']}  {entry['reason'] or '-'}  source {entry['source_id'] or '-'}  " \
           f"generation {entry['generation_id'] or '-'}"
    return f"{line}  -> {entry['replayed_as']}" if entry.get('replayed_as') else line


def list_command(ctx: Context) -> Result:
    data = list_entries(connection(ctx.args), ctx.args.stream, ctx.args.limit)
    lines = [f"{data['stream']}: {data['length']} entries", *map(describe, data['entries'])]
    return Result(data=data, text='\n'.join(lines))


def replay_command(ctx: Context) -> Result:
    args = ctx.args
    if bool(args.id) == args.all:
        raise UsageError('pass --id (repeatable) or --all')
    data = replay(connection(args), args.stream, args.id or None, args.apply)
    head = (f"replayed {data['replayed']} of {data['selected']} entries into {data['stream']}" if args.apply else
            f"would replay {data['selected']} entries into {data['stream']}; rerun with --apply")
    return Result(data=data, text='\n'.join([head, *map(describe, data['entries'])]))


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
        'Re-add dead-lettered entries to the generation stream, then delete them; previews unless --apply',
        effects='write', requires=needs), common)
    target(parser)
    parser.add_argument('--id', action='append', default=[], help='dead-letter entry ID; repeatable')
    parser.add_argument('--all', action='store_true', help='every entry in the dead-letter stream')
    parser.add_argument('--apply', action='store_true', help='replay; without it, only show what would be replayed')

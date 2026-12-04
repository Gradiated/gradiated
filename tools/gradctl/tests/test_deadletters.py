import itertools
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import _path  # noqa: F401
from gradctl import cli, deadletters
from gradctl.core import CliError

STREAM = deadletters.STREAM
DEAD = 'generation-settled-dead:{settlement-0}'
WORKER = Path(__file__).resolve().parents[3] / 'product/services/worker'
VALID = '{"prompt":"secret","model":"m"}'


def worker_parser(message):
    """The worker's parser in brief: the codes and paths it reports for the cases these tests use."""
    if not message.get('generation_id') or not message.get('properties'):
        return {'code': 'EINVALID_STREAM_ENTRY', 'issues': []}
    if set(message) - {'generation_id', 'properties'}:
        return {'code': 'EUNEXPECTED_STREAM_FIELD', 'issues': []}
    try:
        properties = json.loads(message['properties'])
    except json.JSONDecodeError:
        return {'code': 'EINVALID_GENERATION_JSON', 'issues': []}
    if 'model' not in properties:
        return {'code': 'EINVALID_GENERATION_EVENT', 'issues': ['properties.model: invalid_type']}
    return None


class FakeValkey:
    """The stream commands the dead-letter tools send, with the replay script run in Python."""

    def __init__(self, dead=(), fail_xadd=False):
        self.streams = {STREAM: [], DEAD: [(entry_id, list(flat)) for entry_id, flat in dead]}
        self.fail_xadd = fail_xadd
        self.sequence = itertools.count(1)
        self.calls = []
        self.validated = []

    def validate(self, messages):
        self.validated.extend(messages)
        return [worker_parser(message) for message in messages]

    def call(self, commands):
        replies = []
        for command in commands:
            self.calls.append(command)
            try:
                replies.append(self.run(*command))
            except RuntimeError as error:
                return replies, str(error)
        return replies, None

    def run(self, name, *args):
        if name == 'XLEN':
            return len(self.streams.get(args[0], []))
        if name == 'XRANGE':
            return self.xrange(*args)
        if name == 'EVAL':
            script, keys, dead, stream, entry_id, *repair = args
            assert script == deadletters.REPLAY_SCRIPT and keys == '2'
            return self.replay(dead, stream, entry_id, *repair)
        raise AssertionError(f'unexpected command {name}')

    def xrange(self, key, start, end, *count):
        limit = int(count[1]) if count else None
        entries = [entry for entry in self.streams.get(key, []) if self.within(entry[0], start, end)]
        return [[entry_id, list(flat)] for entry_id, flat in entries[:limit]]

    @staticmethod
    def within(entry_id, start, end):
        order = lambda value: tuple(map(int, value.split('-')))  # noqa: E731
        if start.startswith('('):
            low_ok = order(entry_id) > order(start[1:])
        else:
            low_ok = start == '-' or order(entry_id) >= order(start)
        return low_ok and (end == '+' or order(entry_id) <= order(end))

    def replay(self, dead, stream, entry_id, *repair):
        found = [entry for entry in self.streams[dead] if entry[0] == entry_id]
        if not found:
            return None
        flat = found[0][1]
        kept = [item for name, value in zip(flat[0::2], flat[1::2]) if name not in deadletters.DEAD_LETTER_FIELDS
                for item in (name, repair[0] if repair and name == 'properties' else value)]
        if repair and 'properties' not in flat[0::2]:
            kept += ['properties', repair[0]]
        if self.fail_xadd:
            raise RuntimeError('OOM command not allowed')
        new_id = f'1786800000000-{next(self.sequence)}'
        self.streams[stream].append((new_id, kept))
        self.streams[dead].remove(found[0])
        return new_id


def dead_entry(index, reason='EINVALID_STREAM_ID', properties=VALID):
    return (f'1786797061000-{index}',
            ['generation_id', f'0198ad73-a200-7000-8000-{index:012d}', 'properties', properties,
             'dead_letter_source_id', f'1786797000000-{index}', 'dead_letter_reason', reason])


def garbled_entry(index):
    return dead_entry(index, 'EINVALID_GENERATION_JSON', '{"prompt":"secret"')


def properties_file(test, content):
    handle = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8')
    with handle:
        handle.write(content)
    test.addCleanup(os.unlink, handle.name)
    return handle.name


class DeadLetterKeyTests(unittest.TestCase):
    def test_matches_the_worker(self):
        for stream, expected in (
                ('generation-settled:{settlement-0}', DEAD),
                ('stream{tag}suffix', 'stream-dead{tag}suffix'),
                ('generation-settled-test:abc', '{generation-settled-test:abc}-dead')):
            with self.subTest(stream=stream):
                self.assertEqual(deadletters.dead_letter_key(stream), expected)
        for stream in ('stream{}', 'stream{open', 'stream}close'):
            with self.subTest(stream=stream), self.assertRaises(CliError):
                deadletters.dead_letter_key(stream)


class ListTests(unittest.TestCase):
    def test_lists_entries_without_their_properties(self):
        valkey = FakeValkey([dead_entry(1), dead_entry(2, 'EINVALID_STREAM_ENTRY')])

        data = deadletters.list_entries(valkey, STREAM, 100)

        self.assertEqual(data['stream'], DEAD)
        self.assertEqual(data['length'], 2)
        self.assertEqual(data['entries'][1], {
            'id': '1786797061000-2', 'reason': 'EINVALID_STREAM_ENTRY', 'source_id': '1786797000000-2',
            'generation_id': '0198ad73-a200-7000-8000-000000000002', 'fields': ['generation_id', 'properties']})
        self.assertNotIn('secret', json.dumps(data))


class ReplayTests(unittest.TestCase):
    def test_previews_without_changing_anything(self):
        valkey = FakeValkey([dead_entry(1)])

        data = deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=False)

        self.assertEqual((data['selected'], data['replayed'], data['applied']), (1, 0, False))
        self.assertEqual(len(valkey.streams[DEAD]), 1)
        self.assertEqual(valkey.streams[STREAM], [])
        self.assertFalse(any(command[0] == 'EVAL' for command in valkey.calls))

    def test_re_adds_the_original_fields_then_deletes_the_entry(self):
        valkey = FakeValkey([dead_entry(1), dead_entry(2)])

        data = deadletters.replay(valkey, STREAM, ['1786797061000-2'], apply=True)

        self.assertEqual(data['replayed'], 1)
        self.assertEqual(valkey.streams[STREAM], [
            ('1786800000000-1', ['generation_id', '0198ad73-a200-7000-8000-000000000002', 'properties', VALID])])
        self.assertEqual([entry_id for entry_id, _ in valkey.streams[DEAD]], ['1786797061000-1'])
        self.assertEqual(valkey.validated, [
            {'generation_id': '0198ad73-a200-7000-8000-000000000002', 'properties': VALID}])

    def test_replaying_again_does_nothing(self):
        valkey = FakeValkey([dead_entry(1)])
        deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True)

        data = deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True)

        self.assertEqual(data['replayed'], 0)
        self.assertTrue(data['entries'][0]['missing'])
        self.assertEqual(len(valkey.streams[STREAM]), 1)

    def test_replays_every_entry_across_pages(self):
        valkey = FakeValkey([dead_entry(index) for index in range(1, deadletters.PAGE * 2 + 6)])

        data = deadletters.replay(valkey, STREAM, None, apply=True)

        self.assertEqual(data['replayed'], deadletters.PAGE * 2 + 5)
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(len(valkey.streams[STREAM]), deadletters.PAGE * 2 + 5)

    def test_refuses_an_entry_a_new_id_does_not_repair(self):
        for entry in (garbled_entry(2), dead_entry(2, 'EINVALID_STREAM_ENTRY'), dead_entry(2, 'ESOMETHING_NEW')):
            valkey = FakeValkey([dead_entry(1), entry])
            with self.subTest(reason=entry[1][-1]), self.assertRaises(CliError) as raised:
                deadletters.replay(valkey, STREAM, ['1786797061000-1', '1786797061000-2'], apply=True)

            self.assertEqual((raised.exception.code, raised.exception.exit_code), ('refused', 2))
            self.assertIn('1786797061000-2', raised.exception.message)
            self.assertIn('--properties-file', raised.exception.hint)
            self.assertEqual(len(valkey.streams[DEAD]), 2)
            self.assertEqual(valkey.streams[STREAM], [])

    def test_refuses_an_entry_the_worker_rejects(self):
        valkey = FakeValkey([dead_entry(1, properties='{"prompt":"secret"}')])

        with self.assertRaises(CliError) as raised:
            deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True)

        self.assertIn('EINVALID_GENERATION_EVENT', raised.exception.message)
        self.assertEqual(raised.exception.data['entries'][0]['rejection']['issues'], ['properties.model: invalid_type'])
        self.assertEqual(len(valkey.streams[DEAD]), 1)
        self.assertEqual(valkey.streams[STREAM], [])

    def test_replaying_all_skips_entries_the_worker_would_reject(self):
        valkey = FakeValkey([dead_entry(1), garbled_entry(2), dead_entry(3, properties='{}')])

        data = deadletters.replay(valkey, STREAM, None, apply=True)

        self.assertEqual((data['replayed'], data['refused']), (1, 2))
        self.assertEqual([entry_id for entry_id, _ in valkey.streams[DEAD]], ['1786797061000-2', '1786797061000-3'])
        self.assertEqual(len(valkey.validated), 2)
        self.assertNotIn('secret', json.dumps(data))

    def test_keeps_the_entry_when_the_add_fails(self):
        valkey = FakeValkey([dead_entry(1)], fail_xadd=True)

        with self.assertRaises(CliError) as raised:
            deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True)

        self.assertIn('OOM', raised.exception.message)
        self.assertEqual(len(valkey.streams[DEAD]), 1)
        self.assertEqual(valkey.streams[STREAM], [])


class RepairTests(unittest.TestCase):
    def test_replays_with_repaired_properties_the_worker_accepts(self):
        valkey = FakeValkey([garbled_entry(1), garbled_entry(2)])

        data = deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True,
                                  properties='{"prompt":"fixed","model":"m"}')

        self.assertEqual(data['replayed'], 1)
        self.assertTrue(data['entries'][0]['properties_replaced'])
        self.assertEqual(valkey.validated, [{'generation_id': '0198ad73-a200-7000-8000-000000000001',
                                             'properties': '{"prompt":"fixed","model":"m"}'}])
        self.assertEqual(valkey.streams[STREAM], [('1786800000000-1', [
            'generation_id', '0198ad73-a200-7000-8000-000000000001', 'properties', '{"prompt":"fixed","model":"m"}'])])
        self.assertEqual([entry_id for entry_id, _ in valkey.streams[DEAD]], ['1786797061000-2'])
        self.assertNotIn('fixed', json.dumps(data))

    def test_adds_properties_an_entry_lacks(self):
        valkey = FakeValkey([('1786797061000-1', ['generation_id', 'g', 'dead_letter_source_id', '1-1',
                                                  'dead_letter_reason', 'EINVALID_STREAM_ENTRY'])])

        deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True, properties='{"model":"m"}')

        self.assertEqual(valkey.streams[STREAM][0][1], ['generation_id', 'g', 'properties', '{"model":"m"}'])

    def test_refuses_repaired_properties_the_worker_rejects(self):
        valkey = FakeValkey([garbled_entry(1)])

        with self.assertRaises(CliError) as raised:
            deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True, properties='{"prompt":"fixed"}')

        self.assertEqual(raised.exception.code, 'refused')
        self.assertIn('EINVALID_GENERATION_EVENT', raised.exception.message)
        self.assertEqual(valkey.streams[DEAD], [garbled_entry(1)])
        self.assertEqual(valkey.streams[STREAM], [])

    def test_repairs_exactly_one_entry(self):
        valkey = FakeValkey([garbled_entry(1), garbled_entry(2)])
        for ids in (None, ['1786797061000-1', '1786797061000-2']):
            with self.subTest(ids=ids), self.assertRaises(CliError) as raised:
                deadletters.replay(valkey, STREAM, ids, apply=True, properties='{"model":"m"}')
            self.assertEqual(raised.exception.code, 'usage')
        self.assertEqual(valkey.streams[STREAM], [])

    def test_reads_only_a_json_object(self):
        self.assertEqual(deadletters.read_properties(properties_file(self, '{ "a": [1, 2], "b": "é" }')),
                         '{"a":[1,2],"b":"é"}')
        for content in ('[1, 2]', '"text"', '{not json'):
            with self.subTest(content=content), self.assertRaises(CliError) as raised:
                deadletters.read_properties(properties_file(self, content))
            self.assertEqual(raised.exception.code, 'usage')
        with self.assertRaises(CliError):
            deadletters.read_properties('/nonexistent/properties.json')


class CommandTests(unittest.TestCase):
    def run_cli(self, *argv, valkey):
        with mock.patch.object(deadletters, 'connection', return_value=valkey), \
                mock.patch('gradctl.tailnet.require'), \
                mock.patch('sys.stdout') as stdout:
            code = cli.run(['--json', *argv])
        return code, json.loads(''.join(call.args[0] for call in stdout.write.call_args_list))

    def test_replay_needs_ids_or_all(self):
        for argv in ((), ('--id', '1-1', '--all')):
            with self.subTest(argv=argv):
                code, body = self.run_cli('usage', 'dead-letters', 'replay', *argv, valkey=FakeValkey())
                self.assertEqual((code, body['error']['code']), (2, 'usage'))

    def test_replay_previews_by_default(self):
        valkey = FakeValkey([dead_entry(1)])

        code, body = self.run_cli('usage', 'dead-letters', 'replay', '--all', valkey=valkey)

        self.assertEqual(code, 0)
        self.assertEqual((body['data']['selected'], body['data']['applied']), (1, False))
        self.assertEqual(len(valkey.streams[DEAD]), 1)

    def test_replay_repairs_from_a_properties_file(self):
        valkey = FakeValkey([garbled_entry(1)])
        path = properties_file(self, '{"prompt": "fixed", "model": "m"}')

        code, body = self.run_cli('usage', 'dead-letters', 'replay', '--id', '1786797061000-1',
                                  '--properties-file', path, '--apply', valkey=valkey)

        self.assertEqual((code, body['data']['replayed']), (0, 1))
        self.assertEqual(valkey.streams[STREAM][0][1][3], '{"prompt":"fixed","model":"m"}')
        self.assertNotIn('fixed', json.dumps(body))

    def test_replay_refuses_an_invalid_properties_file(self):
        valkey = FakeValkey([garbled_entry(1)])
        path = properties_file(self, '["not", "an", "object"]')

        code, body = self.run_cli('usage', 'dead-letters', 'replay', '--id', '1786797061000-1',
                                  '--properties-file', path, '--apply', valkey=valkey)

        self.assertEqual((code, body['error']['code']), (2, 'usage'))
        self.assertEqual(valkey.streams[DEAD], [garbled_entry(1)])

    def test_replay_all_exits_non_zero_when_it_skips_entries(self):
        valkey = FakeValkey([dead_entry(1), garbled_entry(2)])

        code, body = self.run_cli('usage', 'dead-letters', 'replay', '--all', '--apply', valkey=valkey)

        self.assertEqual((code, body['data']['replayed'], body['data']['refused']), (1, 1, 1))

    def test_catalog_declares_effects(self):
        parser = cli.build_parser()
        entries = {entry['command']: entry for entry in cli.catalog(parser)}
        self.assertEqual(entries['usage dead-letters list']['effects'], 'read')
        self.assertEqual(entries['usage dead-letters replay']['effects'], 'write')
        self.assertEqual(entries['usage dead-letters replay']['requires'], ['kubectl'])


class WorkerPodTests(unittest.TestCase):
    def test_runs_the_commands_in_a_worker_pod(self):
        completed = subprocess.CompletedProcess([], 0, stdout=json.dumps({'replies': [3], 'error': None}),
                                                stderr='')
        with mock.patch('shutil.which', return_value='/usr/bin/kubectl'), \
                mock.patch('subprocess.run', return_value=completed) as run:
            valkey = deadletters.WorkerPodValkey('prod', 'gradiated', 'worker', '/app/services/worker')
            self.assertEqual(valkey.call([['XLEN', DEAD]]), ([3], None))

        argv = run.call_args.args[0]
        self.assertEqual(argv[:argv.index('--')], [
            'kubectl', '--request-timeout=30s', '--context', 'prod', '-n', 'gradiated', 'exec', '-i',
            'deploy/worker', '-c', 'worker'])
        self.assertEqual(json.loads(run.call_args.kwargs['input']),
                         {'workerDir': '/app/services/worker', 'commands': [['XLEN', DEAD]]})

    def test_checks_entries_with_the_worker_parser_in_a_worker_pod(self):
        completed = subprocess.CompletedProcess([], 0, stdout=json.dumps({'validation': [None]}), stderr='')
        with mock.patch('shutil.which', return_value='/usr/bin/kubectl'), \
                mock.patch('subprocess.run', return_value=completed) as run:
            valkey = deadletters.WorkerPodValkey(None, 'gradiated', 'worker', '/app/services/worker')
            self.assertEqual(valkey.validate([{'generation_id': 'g', 'properties': '{}'}]), [None])

        self.assertEqual(json.loads(run.call_args.kwargs['input']), {
            'workerDir': '/app/services/worker', 'validate': [{'generation_id': 'g', 'properties': '{}'}]})


@unittest.skipUnless(shutil.which('node'), 'needs node')
class NodeProgramTests(unittest.TestCase):
    """The program kubectl runs in the worker pod, run here with node against a worker directory."""

    def run_program(self, worker_dir, request):
        result = subprocess.run(['node', '--input-type=module', '-e', deadletters.NODE_PROGRAM],
                                input=json.dumps({'workerDir': str(worker_dir), **request}),
                                capture_output=True, text=True, timeout=60, check=True)
        return json.loads(result.stdout)

    def test_reports_only_codes_and_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            dist = Path(directory) / 'dist'
            dist.mkdir()
            (dist / 'generation-stream-entry.js').write_text(
                'export const parseGenerationStreamEntry = ({ id, message }) => {\n'
                '  if (!/^[0-9]+-0$/.test(id)) throw new Error("bad id");\n'
                '  if (message.properties === "ok") return {};\n'
                '  const error = new Error(`secret ${message.properties}`);\n'
                '  error.code = "EINVALID_GENERATION_EVENT";\n'
                '  error.cause = { issues: [{ path: ["properties", "model", 0], code: "invalid_type",'
                ' message: "secret" }] };\n'
                '  throw error;\n'
                '};\n', encoding='utf-8')

            body = self.run_program(directory, {'validate': [{'properties': 'ok'}, {'properties': 'secret'}]})

        self.assertEqual(body, {'validation': [None, {
            'code': 'EINVALID_GENERATION_EVENT', 'issues': ['properties.model.0: invalid_type']}]})

    @unittest.skipUnless((WORKER / 'dist/generation-stream-entry.js').exists(), 'needs the worker build')
    def test_uses_the_worker_parser(self):
        body = self.run_program(WORKER, {'validate': [
            {'generation_id': 'g', 'properties': '{"prompt":"secret"'},
            {'generation_id': 'g', 'properties': '{"prompt":"secret"}'},
            {'generation_id': 'g', 'properties': '{}', 'extra': 'x'},
            {'generation_id': 'g'}]})

        codes = [rejection and rejection['code'] for rejection in body['validation']]
        self.assertEqual(codes, ['EINVALID_GENERATION_JSON', 'EINVALID_GENERATION_EVENT',
                                 'EUNEXPECTED_STREAM_FIELD', 'EINVALID_STREAM_ENTRY'])
        self.assertTrue(body['validation'][1]['issues'])
        self.assertNotIn('secret', json.dumps(body))


if __name__ == '__main__':
    unittest.main()

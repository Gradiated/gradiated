import itertools
import json
import subprocess
import unittest
from unittest import mock

import _path  # noqa: F401
from gradctl import cli, deadletters
from gradctl.core import CliError

STREAM = deadletters.STREAM
DEAD = 'generation-settled-dead:{settlement-0}'


class FakeValkey:
    """The stream commands the dead-letter tools send, with the replay script run in Python."""

    def __init__(self, dead=(), fail_xadd=False):
        self.streams = {STREAM: [], DEAD: [(entry_id, list(flat)) for entry_id, flat in dead]}
        self.fail_xadd = fail_xadd
        self.sequence = itertools.count(1)
        self.calls = []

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
            script, keys, dead, stream, entry_id = args
            assert script == deadletters.REPLAY_SCRIPT and keys == '2'
            return self.replay(dead, stream, entry_id)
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

    def replay(self, dead, stream, entry_id):
        found = [entry for entry in self.streams[dead] if entry[0] == entry_id]
        if not found:
            return None
        flat = found[0][1]
        kept = [item for name, value in zip(flat[0::2], flat[1::2])
                if name not in deadletters.DEAD_LETTER_FIELDS for item in (name, value)]
        if self.fail_xadd:
            raise RuntimeError('OOM command not allowed')
        new_id = f'1786800000000-{next(self.sequence)}'
        self.streams[stream].append((new_id, kept))
        self.streams[dead].remove(found[0])
        return new_id


def dead_entry(index, reason='EINVALID_GENERATION_JSON'):
    return (f'1786797061000-{index}',
            ['generation_id', f'0198ad73-a200-7000-8000-{index:012d}', 'properties', '{"prompt":"secret"',
             'dead_letter_source_id', f'1786797000000-{index}', 'dead_letter_reason', reason])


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
            ('1786800000000-1', ['generation_id', '0198ad73-a200-7000-8000-000000000002',
                                 'properties', '{"prompt":"secret"'])])
        self.assertEqual([entry_id for entry_id, _ in valkey.streams[DEAD]], ['1786797061000-1'])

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

    def test_keeps_the_entry_when_the_add_fails(self):
        valkey = FakeValkey([dead_entry(1)], fail_xadd=True)

        with self.assertRaises(CliError) as raised:
            deadletters.replay(valkey, STREAM, ['1786797061000-1'], apply=True)

        self.assertIn('OOM', raised.exception.message)
        self.assertEqual(len(valkey.streams[DEAD]), 1)
        self.assertEqual(valkey.streams[STREAM], [])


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


if __name__ == '__main__':
    unittest.main()

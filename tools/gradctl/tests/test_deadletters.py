import itertools
import json
import os
import re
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
GROUP = deadletters.GROUP
VALID = '{"prompt":"secret","model":"m"}'


def worker_parser(message, accepts_future_field=False):
    """The worker's parser in brief: the codes and paths it reports for the cases these tests use."""
    if not message.get('generation_id') or not message.get('properties'):
        return {'code': 'EINVALID_STREAM_ENTRY', 'issues': []}
    if set(message) - {'generation_id', 'properties'}:
        return {'code': 'EUNEXPECTED_STREAM_FIELD', 'issues': []}
    try:
        properties = json.loads(message['properties'])
    except json.JSONDecodeError:
        return {'code': 'EINVALID_GENERATION_JSON', 'issues': []}
    if 'model' not in properties or ('future_field' in properties and not accepts_future_field):
        return {'code': 'EINVALID_GENERATION_EVENT', 'issues': ['properties.model: invalid_type']}
    return None


class FakeValkey:
    """The stream and consumer-group commands the dead-letter tools send, with their scripts run in Python."""

    def __init__(self, dead=(), fail_xadd=False, stream=(), pending=None, reclaim_before_move=False, deliveries=1):
        self.streams = {STREAM: [(entry_id, list(flat)) for entry_id, flat in stream],
                        DEAD: [(entry_id, list(flat)) for entry_id, flat in dead]}
        self.pending = {entry_id: [consumer, deliveries] for entry_id, consumer in (pending or {}).items()}
        self.fail_xadd = fail_xadd
        self.reclaim_before_move = reclaim_before_move
        self.accepts_future_field = False
        self.sequence = itertools.count(1)
        self.calls = []
        self.validated = []
        self.validated_ids = []

    def validate(self, messages, ids=None):
        self.validated.extend(messages)
        self.validated_ids.append(ids)
        return [worker_parser(message, self.accepts_future_field) for message in messages]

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
        if name == 'XREVRANGE':
            key, end, start, _, count = args
            return list(reversed(self.xrange(key, start, end)))[:int(count)]
        if name == 'XPENDING':
            key, group, start, end, count = args
            self.check_group(key, group)
            assert start == end and count == '1'
            return [[start, self.pending[start][0], 1500, self.pending[start][1]]] if start in self.pending else []
        if name == 'EVAL':
            script, keys, *rest = args
            if script == deadletters.CLAIM_SCRIPT:
                assert keys == '1'
                return self.claim(*rest)
            assert keys == '2'
            if script == deadletters.REPLAY_SCRIPT:
                return self.replay(*rest)
            assert script == deadletters.DEAD_LETTER_SCRIPT
            return self.dead_letter(*rest)
        raise AssertionError(f'unexpected command {name}')

    def check_group(self, key, group):
        if key != STREAM or group != GROUP:
            raise RuntimeError('NOGROUP No such key or consumer group')

    def claim(self, stream, group, consumer, entry_id):
        self.check_group(stream, group)
        if entry_id not in self.pending:
            return [0, 0]
        deliveries = self.pending[entry_id][1]
        if deliveries <= 1:
            return [0, deliveries]
        if not self.find(STREAM, entry_id):
            del self.pending[entry_id]
        else:
            self.pending[entry_id][0] = 'worker-1' if self.reclaim_before_move else consumer
        return [1, deliveries]

    def find(self, key, entry_id):
        return next((entry for entry in self.streams[key] if entry[0] == entry_id), None)

    def dead_letter(self, stream, dead, group, consumer, entry_id, reason, *note):
        self.check_group(stream, group)
        if self.pending.get(entry_id, [None])[0] != consumer:
            return 0
        found = self.find(stream, entry_id)
        if not found:
            return 0
        fields = [*found[1], 'dead_letter_source_id', entry_id, 'dead_letter_reason', reason]
        if note:
            fields += ['dead_letter_note', note[0]]
        self.streams[dead].append((f'1786800000000-{next(self.sequence)}', fields))
        del self.pending[entry_id]
        self.streams[stream].remove(found)
        return 1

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


def fields_dict(flat):
    return dict(zip(flat[0::2], flat[1::2]))


def stalled_entry(index):
    return (f'1786797000000-{index}',
            ['generation_id', f'0198ad73-a200-7000-8000-{index:012d}',
             'properties', '{"prompt":"secret","model":"m","future_field":1}'])


def valid_entry(index):
    """An entry the worker accepts: pending only because its ClickHouse insert keeps failing."""
    return (f'1786797000000-{index}', ['generation_id', f'0198ad73-a200-7000-8000-{index:012d}', 'properties', VALID])


def extra_field_entry(index):
    entry_id, flat = stalled_entry(index)
    return entry_id, [*flat[:3], VALID, 'future_stream_field', 'x']


def stalled(*indexes, deliveries=3, **options):
    """Entries a worker rejected on every pass so far: pending, delivered `deliveries` times."""
    return pending_stream([stalled_entry(index) for index in indexes], deliveries=deliveries, **options)


def pending_stream(entries, deliveries=3, **options):
    return FakeValkey(stream=entries, pending={entry_id: 'worker-1' for entry_id, _ in entries},
                      deliveries=deliveries, **options)


def properties_file(test, content):
    handle = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8')
    with handle:
        handle.write(content)
    test.addCleanup(os.unlink, handle.name)
    return handle.name


class WorkerScriptTests(unittest.TestCase):
    def test_moves_with_the_worker_script_verbatim(self):
        source = (WORKER / 'src/generation-dead-letter.ts').read_text(encoding='utf-8')
        match = re.search(r'export const deadLetterScript = `(.*?)`;', source, re.S)
        self.assertIsNotNone(match)
        self.assertEqual(deadletters.DEAD_LETTER_SCRIPT, match.group(1))
        self.assertIn(f'"{deadletters.MOVE_REASON}"', source)

    def test_claims_with_the_worker_claim_script_verbatim(self):
        source = (WORKER / 'src/generation-dead-letter.ts').read_text(encoding='utf-8')
        match = re.search(r'export const operatorClaimScript = `(.*?)`;', source, re.S)
        self.assertIsNotNone(match)
        self.assertEqual(deadletters.CLAIM_SCRIPT, match.group(1))

    def test_moves_only_the_worker_stall_reasons(self):
        source = (WORKER / 'src/generation-dead-letter.ts').read_text(encoding='utf-8')
        match = re.search(r'export const stallReasons: readonly StallReason\[\] = \[(.*?)\];', source, re.S)
        self.assertIsNotNone(match)
        self.assertEqual(deadletters.STALL_REASONS, tuple(re.findall(r'"([A-Z_]+)"', match.group(1))))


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


class MoveTests(unittest.TestCase):
    def test_previews_without_changing_anything(self):
        valkey = stalled(1)

        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=False)

        self.assertEqual((data['selected'], data['moved'], data['applied']), (1, 0, False))
        entry = data['entries'][0]
        self.assertEqual((entry['status'], entry['consumer'], entry['deliveries']), ('would_move', 'worker-1', 3))
        self.assertEqual(entry['fields'], ['generation_id', 'properties'])
        self.assertEqual(entry['rejection'], {'code': 'EINVALID_GENERATION_EVENT',
                                              'issues': ['properties.model: invalid_type']})
        self.assertEqual(valkey.validated_ids, [['1786797000000-1']])
        self.assertEqual(valkey.validated, [fields_dict(stalled_entry(1)[1])])
        self.assertEqual(len(valkey.streams[STREAM]), 1)
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertFalse(any(command[0] == 'EVAL' for command in valkey.calls))
        self.assertNotIn('secret', json.dumps(data))

    def test_claims_the_entry_then_dead_letters_it_with_the_worker_script(self):
        valkey = stalled(1, 2)

        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-2'], ' gateway bug ', apply=True)

        self.assertEqual(data['moved'], 1)
        self.assertEqual(data['entries'][0]['status'], 'moved')
        self.assertEqual(data['entries'][0]['dead_letter_id'], '1786800000000-1')
        self.assertIn(['EVAL', deadletters.CLAIM_SCRIPT, '1', STREAM, GROUP, 'gradctl', '1786797000000-2'],
                      valkey.calls)
        self.assertEqual(valkey.streams[DEAD], [('1786800000000-1', [
            *stalled_entry(2)[1], 'dead_letter_source_id', '1786797000000-2',
            'dead_letter_reason', 'EMOVED_BY_OPERATOR', 'dead_letter_note', 'gateway bug'])])
        self.assertEqual([entry_id for entry_id, _ in valkey.streams[STREAM]], ['1786797000000-1'])
        self.assertEqual(list(valkey.pending), ['1786797000000-1'])

    def test_moving_again_does_nothing(self):
        valkey = stalled(1)
        deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)
        evals = sum(command[0] == 'EVAL' for command in valkey.calls)

        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual(data['moved'], 0)
        self.assertEqual(data['entries'][0]['status'], 'already_moved')
        self.assertEqual(data['entries'][0]['dead_letter_id'], '1786800000000-1')
        self.assertEqual(len(valkey.streams[DEAD]), 1)
        self.assertEqual(sum(command[0] == 'EVAL' for command in valkey.calls), evals)

    def test_refuses_ids_that_are_not_pending_before_moving_any(self):
        valkey = stalled(1)
        valkey.streams[STREAM].append(stalled_entry(2))  # delivered and acknowledged, not yet trimmed
        for ids in (['1786797000000-1', '1786797000000-2'], ['1786797000000-1', '1786797000000-9']):
            with self.subTest(ids=ids), self.assertRaises(CliError) as raised:
                deadletters.move(valkey, STREAM, GROUP, ids, 'gateway bug', apply=True)
            self.assertEqual((raised.exception.code, raised.exception.exit_code), ('not_pending', 2))
            self.assertIn(ids[1], raised.exception.message)
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(list(valkey.pending), ['1786797000000-1'])

    def test_refuses_an_entry_delivered_once_before_moving_any(self):
        valkey = stalled(1, 2)
        valkey.pending['1786797000000-2'][1] = 1  # read once by a worker, maybe mid-insert
        for apply in (False, True):
            with self.subTest(apply=apply), self.assertRaises(CliError) as raised:
                deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1', '1786797000000-2'], 'gateway bug',
                                 apply=apply)
            self.assertEqual((raised.exception.code, raised.exception.exit_code), ('not_stalled', 2))
            self.assertIn('1786797000000-2 (delivered once; a worker may be ingesting it now)',
                          raised.exception.message)
            self.assertNotIn('1786797000000-1', raised.exception.message)
        self.assertFalse(any(command[0] == 'EVAL' for command in valkey.calls))
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(len(valkey.streams[STREAM]), 2)
        self.assertEqual(valkey.pending, {'1786797000000-1': ['worker-1', 3], '1786797000000-2': ['worker-1', 1]})

    def test_moves_a_schema_rejected_entry_delivered_twice(self):
        valkey = stalled(1, deliveries=2)

        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual((data['moved'], data['entries'][0]['status']), (1, 'moved'))
        self.assertEqual(data['entries'][0]['rejection']['code'], 'EINVALID_GENERATION_EVENT')
        self.assertEqual(valkey.pending, {})

    def test_moves_an_entry_with_an_unexpected_stream_field(self):
        valkey = pending_stream([extra_field_entry(1)])

        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual((data['moved'], data['entries'][0]['status']), (1, 'moved'))
        self.assertEqual(data['entries'][0]['rejection']['code'], 'EUNEXPECTED_STREAM_FIELD')
        self.assertEqual(valkey.streams[STREAM], [])
        self.assertEqual(fields_dict(valkey.streams[DEAD][0][1])['dead_letter_reason'], 'EMOVED_BY_OPERATOR')

    def test_refuses_a_valid_entry_however_often_it_was_delivered(self):
        # A mistyped ID: the entry parses fine and is pending only because ClickHouse inserts keep failing.
        valkey = pending_stream([valid_entry(1)], deliveries=12)
        for apply in (False, True):
            with self.subTest(apply=apply), self.assertRaises(CliError) as raised:
                deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=apply)
            self.assertEqual((raised.exception.code, raised.exception.exit_code), ('not_stalled', 2))
            self.assertIn('1786797000000-1 (parses fine: a valid entry is not stalled by its content',
                          raised.exception.message)
            self.assertNotIn('secret', json.dumps(raised.exception.data))
        self.assertFalse(any(command[0] == 'EVAL' for command in valkey.calls))
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(valkey.streams[STREAM], [valid_entry(1)])
        self.assertEqual(valkey.pending, {'1786797000000-1': ['worker-1', 12]})

    def test_refuses_a_batch_with_one_valid_entry_before_moving_any(self):
        valkey = pending_stream([stalled_entry(1), extra_field_entry(2), valid_entry(3)])
        ids = ['1786797000000-1', '1786797000000-2', '1786797000000-3']

        with self.assertRaises(CliError) as raised:
            deadletters.move(valkey, STREAM, GROUP, ids, 'gateway bug', apply=True)

        self.assertEqual(raised.exception.code, 'not_stalled')
        self.assertIn('1786797000000-3 (parses fine', raised.exception.message)
        self.assertNotIn('1786797000000-1', raised.exception.message)
        self.assertEqual(valkey.validated_ids, [ids])
        self.assertFalse(any(command[0] == 'EVAL' for command in valkey.calls))
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(len(valkey.streams[STREAM]), 3)
        self.assertEqual(list(valkey.pending), ids)

    def test_refuses_an_entry_the_worker_dead_letters_itself(self):
        valkey = pending_stream([(stalled_entry(1)[0], garbled_entry(1)[1][:4])])

        with self.assertRaises(CliError) as raised:
            deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual(raised.exception.code, 'not_stalled')
        self.assertIn('EINVALID_GENERATION_JSON, not a stall reason', raised.exception.message)
        self.assertEqual(valkey.streams[DEAD], [])

    def test_the_claim_rechecks_the_delivery_count(self):
        valkey = stalled(1)
        claim = valkey.claim

        def delivered_once_meanwhile(*args):
            valkey.pending['1786797000000-1'][1] = 1
            return claim(*args)

        valkey.claim = delivered_once_meanwhile
        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual((data['moved'], data['entries'][0]['status']), (0, 'not_moved'))
        self.assertFalse(any(command[1] == deadletters.DEAD_LETTER_SCRIPT for command in valkey.calls
                             if command[0] == 'EVAL'))
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(valkey.pending['1786797000000-1'][0], 'worker-1')

    def test_refuses_a_pending_id_whose_entry_left_the_stream(self):
        valkey = stalled(1)
        valkey.streams[STREAM].clear()

        with self.assertRaises(CliError) as raised:
            deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual(raised.exception.code, 'not_pending')
        self.assertFalse(raised.exception.data['entries'][0]['in_stream'])

    def test_refuses_a_missing_group(self):
        with self.assertRaises(CliError) as raised:
            deadletters.move(stalled(1), STREAM, 'other-group', ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertIn('NOGROUP', raised.exception.message)

    def test_leaves_an_entry_a_worker_reclaimed_first(self):
        valkey = stalled(1, reclaim_before_move=True)

        data = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        self.assertEqual((data['moved'], data['entries'][0]['status']), (0, 'not_moved'))
        self.assertEqual(valkey.streams[DEAD], [])
        self.assertEqual(len(valkey.streams[STREAM]), 1)

    def test_needs_reason_text(self):
        with self.assertRaises(CliError) as raised:
            deadletters.move(stalled(1), STREAM, GROUP, ['1786797000000-1'], '  ', apply=True)

        self.assertEqual(raised.exception.code, 'usage')

    def test_replays_a_moved_entry_once_the_worker_accepts_it(self):
        valkey = stalled(1)
        moved = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)
        dead_id = moved['entries'][0]['dead_letter_id']
        listed = deadletters.list_entries(valkey, STREAM, 10)['entries'][0]
        self.assertEqual((listed['reason'], listed['note']), ('EMOVED_BY_OPERATOR', 'gateway bug'))

        with self.assertRaises(CliError) as raised:
            deadletters.replay(valkey, STREAM, [dead_id], apply=True)
        self.assertIn('EINVALID_GENERATION_EVENT', raised.exception.message)

        valkey.accepts_future_field = True
        data = deadletters.replay(valkey, STREAM, [dead_id], apply=True)

        self.assertEqual(data['replayed'], 1)
        self.assertEqual(valkey.validated[-1], fields_dict(stalled_entry(1)[1]))
        self.assertEqual(valkey.streams[STREAM], [('1786800000000-2', stalled_entry(1)[1])])
        self.assertEqual(valkey.streams[DEAD], [])

    def test_repairs_a_moved_entry_from_a_properties_file(self):
        valkey = stalled(1)
        moved = deadletters.move(valkey, STREAM, GROUP, ['1786797000000-1'], 'gateway bug', apply=True)

        data = deadletters.replay(valkey, STREAM, [moved['entries'][0]['dead_letter_id']], apply=True,
                                  properties='{"prompt":"secret","model":"m"}')

        self.assertEqual(data['replayed'], 1)
        self.assertEqual(valkey.streams[STREAM][0][1], [
            'generation_id', '0198ad73-a200-7000-8000-000000000001', 'properties', '{"prompt":"secret","model":"m"}'])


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

    def test_move_previews_by_default(self):
        valkey = stalled(1)

        code, body = self.run_cli('usage', 'dead-letters', 'move', '--id', '1786797000000-1',
                                  '--reason', 'gateway bug', valkey=valkey)

        self.assertEqual(code, 0)
        self.assertEqual((body['data']['entries'][0]['status'], body['data']['applied']), ('would_move', False))
        self.assertEqual(valkey.streams[DEAD], [])

    def test_move_applies(self):
        valkey = stalled(1)

        code, body = self.run_cli('usage', 'dead-letters', 'move', '--id', '1786797000000-1',
                                  '--reason', 'gateway bug', '--apply', valkey=valkey)

        self.assertEqual((code, body['data']['moved']), (0, 1))
        self.assertEqual(len(valkey.streams[DEAD]), 1)

    def test_move_refuses_an_entry_delivered_once(self):
        valkey = stalled(1, deliveries=1)

        code, body = self.run_cli('usage', 'dead-letters', 'move', '--id', '1786797000000-1',
                                  '--reason', 'gateway bug', '--apply', valkey=valkey)

        self.assertEqual((code, body['error']['code']), (2, 'not_stalled'))
        self.assertIn('delivered once; a worker may be ingesting it now', body['error']['message'])
        self.assertEqual(valkey.streams[DEAD], [])

    def test_move_refuses_an_entry_that_parses(self):
        valkey = pending_stream([valid_entry(1)], deliveries=5)

        code, body = self.run_cli('usage', 'dead-letters', 'move', '--id', '1786797000000-1',
                                  '--reason', 'gateway bug', '--apply', valkey=valkey)

        self.assertEqual((code, body['error']['code']), (2, 'not_stalled'))
        self.assertIn('parses fine', body['error']['message'])
        self.assertEqual(valkey.streams[DEAD], [])

    def test_move_needs_ids(self):
        code, body = self.run_cli('usage', 'dead-letters', 'move', '--reason', 'x', valkey=stalled(1))
        self.assertEqual((code, body['error']['code']), (2, 'usage'))

    def test_move_fails_when_an_entry_was_not_moved(self):
        code, body = self.run_cli('usage', 'dead-letters', 'move', '--id', '1786797000000-1', '--reason', 'x',
                                  '--apply', valkey=stalled(1, reclaim_before_move=True))
        self.assertEqual((code, body['data']['entries'][0]['status']), (1, 'not_moved'))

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
        self.assertEqual(entries['usage dead-letters move']['effects'], 'write')
        self.assertEqual(entries['usage dead-letters move']['requires'], ['kubectl'])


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

    def test_checks_entries_under_their_own_ids(self):
        completed = subprocess.CompletedProcess([], 0, stdout=json.dumps({'validation': [None]}), stderr='')
        with mock.patch('shutil.which', return_value='/usr/bin/kubectl'), \
                mock.patch('subprocess.run', return_value=completed) as run:
            valkey = deadletters.WorkerPodValkey(None, 'gradiated', 'worker', '/app/services/worker')
            valkey.validate([{'generation_id': 'g', 'properties': '{}'}], ['1786797000000-1'])

        self.assertEqual(json.loads(run.call_args.kwargs['input'])['ids'], ['1786797000000-1'])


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

    def test_parses_under_the_given_ids(self):
        with tempfile.TemporaryDirectory() as directory:
            dist = Path(directory) / 'dist'
            dist.mkdir()
            (dist / 'generation-stream-entry.js').write_text(
                'export const parseGenerationStreamEntry = ({ id }) => {\n'
                '  if (id === "1786797000000-1") return {};\n'
                '  throw Object.assign(new Error(id), { code: "EINVALID_STREAM_ID" });\n'
                '};\n', encoding='utf-8')

            body = self.run_program(directory, {'validate': [{}, {}], 'ids': ['1786797000000-1', 'nope']})

        self.assertEqual(body, {'validation': [None, {'code': 'EINVALID_STREAM_ID', 'issues': []}]})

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


class CallErrorRedactionTest(unittest.TestCase):
    def test_a_refused_command_never_reports_earlier_raw_replies(self) -> None:
        secret = {'properties': '{"prompt": "private"}'}

        class Fake:
            def call(self, commands):
                return [[['1-0', ['properties', secret['properties']]]]], 'ERR Invalid stream ID'

        with self.assertRaises(deadletters.CliError) as raised:
            deadletters.call(Fake(), [['XRANGE', 's', '1-0', '1-0'], ['XRANGE', 's', 'bad', 'bad']])
        self.assertEqual(raised.exception.data, {'completed_commands': 1})
        self.assertNotIn('private', json.dumps(raised.exception.data))
        self.assertNotIn('private', str(raised.exception))

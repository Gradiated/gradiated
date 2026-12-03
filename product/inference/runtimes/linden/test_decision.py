"""Published decision versions on linden-1 (decision.py, the shared head_bundles module and service.py's decision path),
without a GPU: a fake SGLang returns label log probabilities and last hidden states."""
import asyncio
import copy
import dataclasses
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parent
LORA = ROOT.parents[1] / 'lora'
spec = importlib.util.spec_from_file_location('kev_http', ROOT.parent / 'kev/adapter.py')
adapter = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = adapter
spec.loader.exec_module(adapter)
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(LORA))
import decision  # noqa: E402
import head_bundles  # noqa: E402
import prompt  # noqa: E402

spec = importlib.util.spec_from_file_location('linden_service_decision', ROOT / 'service.py')
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)



class Tokenizer:
    """test_linden_service's word-level stand-in for the Gemma tokenizer."""

    def __init__(self):
        self.vocab = {}

    def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=True, enable_thinking=False):
        text = ''.join(f'<{m["role"]}>\n{m["content"]}\n' for m in messages)
        return text + ('<assistant>\n' if add_generation_prompt else '')

    def encode(self, text, add_special_tokens=False):
        return [self.vocab.setdefault(piece, len(self.vocab)) for piece in re.findall(r'\s*\S+|\s+$', text)]

    def decode(self, ids):
        reverse = {v: k for k, v in self.vocab.items()}
        return ''.join(reverse[i] for i in ids)


class HTTPError(Exception):
    def __init__(self, status):
        super().__init__(status)
        self.response = type('Response', (), {'status_code': status})()

FIXTURE = json.loads((ROOT / 'fixtures/decision_parity.json').read_text())
WORKSPACE = '0b3c6f1e-6a43-4bd4-9a39-6d6f0c2f8a11'
VERSION = '5d7e8f90-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
MODEL = f'{WORKSPACE}/{VERSION}'


def fixture_config(hidden_size=FIXTURE['hidden_size'], head_hidden=FIXTURE['head_hidden']):
    questions = FIXTURE['questions']
    return {
        'format': 'decision_bundle', 'format_version': 3, 'base_model': 'gradiated/linden-1',
        'base_model_repo': 'gradiated/linden-1', 'base_model_revision': decision.FEATURE_REVISION,
        'serving_revision': service.REVISION, 'adapter': {'kind': 'frozen_head'},
        'head': {'kind': 'residual_mlp', 'hidden': head_hidden, 'activation': 'gelu_erf',
                 'layer_norm_eps': FIXTURE['layer_norm_eps']},
        'pooling': 'answer_token', 'prompt_format': 'linden@1', 'prompt_sha256': decision.PROMPT_SHA256,
        'hidden_size': hidden_size, 'max_seq_len': 8192,
        'questions': {name: {'type': q['type'], 'options': q['options'],
                             'instructions': f'About {name}?', 'criteria': q['criteria']}
                      for name, q in questions.items()},
        'heads': {name: {'init': q['init'], 'temperature': q['temperature'], 'outputs': q['outputs'],
                         'loss': q['loss']} for name, q in questions.items()},
        'calibrated': True, 'head_file': 'decision_head.safetensors',
    }


def fixture_tensors():
    return {f'{name}.{key}': np.asarray(value, dtype=np.float32)
            for name, q in FIXTURE['questions'].items() for key, value in q['tensors'].items()}


def write_bundle(directory, config=None, tensors=None):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / decision.CONFIG_FILE).write_text(json.dumps(fixture_config() if config is None else config))
    head_bundles.write_f32_safetensors(directory / decision.HEAD_FILE, fixture_tensors() if tensors is None else tensors)
    return directory


SERVING = decision.Serving('gradiated/linden-1', service.REVISION, FIXTURE['hidden_size'], service.MAX_TOKENS)


def load(directory, adapter=None):
    return decision.load_bundle((directory, adapter), SERVING, head_bundles.read_f32_safetensors)


def reference(kind, tensors, temperature, eps, h, z):
    """The brief's Answer block in float64, written independently of decision.py."""
    t = {k: np.asarray(v, dtype=np.float64) for k, v in tensors.items()}
    h = np.asarray(h, dtype=np.float64)
    z = np.asarray(z, dtype=np.float64)
    base = np.array([z[0] - z[1]]) if kind == 'noul' else z[:t['fc2.bias'].shape[0]]
    x = (h - h.mean()) / np.sqrt(h.var() + eps) * t['norm.weight'] + t['norm.bias']
    x = t['fc1.weight'] @ x + t['fc1.bias']
    x = 0.5 * x * (1 + np.array([math.erf(v / math.sqrt(2)) for v in x]))
    return t['alpha'][0] * base + t['fc2.weight'] @ x + t['fc2.bias']


def answer(engine, data):
    """As the HTTP path does: load the version first, then answer with it."""
    model = data.get('model')
    return engine.answer(data, engine.bundle(model) if model != service.MODEL else None)


class FakeSGLang:
    """Label log probabilities favouring the first label, and a hidden state derived from the prompt text."""

    http_error = HTTPError

    def __init__(self, tokenizer, width, hidden=None, logprobs=None):
        self.tokenizer, self.width = tokenizer, width
        self.hidden_override, self.logprobs = hidden, logprobs
        self.calls, self.prefills, self.texts = [], [], []

    def prefill(self, text):
        self.prefills.append(text)
        return len(self.tokenizer.encode(text))

    def hidden(self, text):
        seed = int.from_bytes(hashlib.sha256(text.encode()).digest()[:4], 'little')
        return np.random.default_rng(seed).normal(0.3, 2.0, self.width).astype(np.float32)

    def score(self, texts, label_ids, hidden=False):
        self.calls.append(hidden)
        self.texts.extend(texts)
        out = []
        for text, ids in zip(texts, label_ids):
            row = list(self.logprobs or [-0.2 - 0.7 * i for i in range(len(ids))])[:len(ids)]
            tokens = len(self.tokenizer.encode(text))
            if hidden:
                vector = self.hidden(text) if self.hidden_override is None else self.hidden_override
                out.append((row, tokens, vector))
            else:
                out.append((row, tokens))
        return out


def request_questions(order=None):
    questions = {}
    for name, q in FIXTURE['questions'].items():
        criteria = q['criteria']
        if q['type'] == 'choice' and order is not None:
            criteria = {key: criteria[key] for key in order}
        questions[name] = {'type': q['type'], 'instructions': f'About {name}?', 'criteria': criteria}
    return questions


class Fetch:
    def __init__(self, directory, error=None):
        self.directory, self.error, self.calls, self.released = directory, error, 0, 0

    def __call__(self, workspace_id, version_id):
        self.calls += 1
        if self.error is not None:
            raise self.error
        return self.directory, None

    def release(self, found):
        self.released += 1


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def engine(self, fetch=None, width=FIXTURE['hidden_size'], **fake):
        tokenizer = Tokenizer()
        sglang = FakeSGLang(tokenizer, width, **fake)
        fetch = fetch or Fetch(write_bundle(self.tmp / VERSION))
        heads = head_bundles.HeadStore(fetch, lambda found: load(*found), 1 << 30, noun='decision version')
        return service.Engine(prompt.Renderer(tokenizer), sglang, lambda: True, heads), sglang, fetch


class ParityTests(Case):
    def test_heads_match_grads_recipe_code(self):
        bundle = load(write_bundle(self.tmp / 'b'))
        self.assertEqual(list(bundle.heads), list(FIXTURE['questions']))
        for name, q in FIXTURE['questions'].items():
            head = bundle.heads[name]
            question = {'type': q['type'], 'instructions': None, 'criteria': q['criteria']}
            for case in q['cases']:
                np.testing.assert_allclose(head.logits(case['h'], case['z']), case['logits'], atol=1e-5, rtol=0)
                got, want = head.answer(question, case['h'], case['z']), case['answer']
                self.assertEqual(set(got), set(want))
                self.assertTrue(service.valid_answer(got, question))
                for field, value in want.items():
                    if isinstance(value, dict) and field == 'probabilities':
                        self.assertEqual(list(got[field]), list(value))
                        np.testing.assert_allclose(list(got[field].values()), list(value.values()), atol=1e-5)
                    elif isinstance(value, float):
                        self.assertAlmostEqual(got[field], value, delta=1e-5)
                    else:
                        self.assertEqual(got[field], value)

    def test_float32_heads_match_a_float64_reference_at_linden_width(self):
        rng = np.random.default_rng(7)
        width, size = 256, service.SERVING_HIDDEN_SIZE
        for kind, k in (('choice', 7), ('noul', 1), ('score', 5)):
            tensors = {'alpha': rng.normal(1, 0.2, 1), 'norm.weight': rng.normal(1, 0.1, size),
                       'norm.bias': rng.normal(0, 0.1, size), 'fc1.weight': rng.normal(0, size ** -0.5, (width, size)),
                       'fc1.bias': rng.normal(0, 0.05, width), 'fc2.weight': rng.normal(0, width ** -0.5, (k, width)),
                       'fc2.bias': rng.normal(0, 0.05, k)}
            tensors = {key: value.astype(np.float32) for key, value in tensors.items()}
            options = ('true', 'false') if kind == 'noul' else tuple(str(i) for i in range(k))
            head = decision.Head(kind, options, 1.0, 1e-5, np.float32(tensors['alpha'][0]), tensors['norm.weight'],
                                 tensors['norm.bias'], tensors['fc1.weight'], tensors['fc1.bias'],
                                 tensors['fc2.weight'], tensors['fc2.bias'])
            for _ in range(5):
                # linden-1's final hidden states are large and uneven; the label log probabilities are negative.
                h = (rng.normal(0, 4, size) * rng.choice([1, 1, 1, 30], size)).astype(np.float32)
                z = -rng.gamma(2, 3, max(k, 2))
                np.testing.assert_allclose(head.logits(h, z), reference(kind, tensors, 1.0, 1e-5, h, z),
                                           atol=1e-5, rtol=1e-6)

    def test_a_constant_shift_of_the_label_log_probabilities_changes_no_answer(self):
        bundle = load(write_bundle(self.tmp / 'b'))
        for name, q in FIXTURE['questions'].items():
            case, question = q['cases'][0], {'type': q['type'], 'criteria': q['criteria']}
            shifted = [v - 3.75 for v in case['z']]
            a, b = bundle.heads[name].answer(question, case['h'], case['z']), bundle.heads[name].answer(
                question, case['h'], shifted)
            for field in a:
                if isinstance(a[field], float):
                    self.assertAlmostEqual(a[field], b[field], delta=1e-5)


class BundleValidationTests(Case):
    def assert_refused(self, mutate=None, tensors=None, adapter=None, text=None):
        config = copy.deepcopy(fixture_config())
        if mutate:
            mutate(config)
        directory = write_bundle(self.tmp / f'b{len(list(self.tmp.iterdir()))}', config, tensors)
        if text is not None:
            (directory / decision.CONFIG_FILE).write_text(text)
        with self.assertRaises(ValueError) as caught:
            load(directory, adapter)
        return str(caught.exception)

    def test_the_contract_is_enforced_at_load(self):
        def setter(path, value):
            def mutate(config):
                target = config
                for key in path[:-1]:
                    target = target[key]
                target[path[-1]] = value
            return mutate

        refusals = {
            ('format',): 'router_bundle', ('format_version',): 2, ('base_model_repo',): 'google/gemma-4-31b',
            ('base_model_revision',): 'f' * 40, ('serving_revision',): 'e' * 40, ('adapter', 'kind'): 'lora',
            ('head', 'kind'): 'mlp', ('head', 'activation'): 'gelu_tanh', ('head', 'layer_norm_eps'): 0,
            ('pooling',): 'last_token', ('prompt_format',): 'linden@2', ('prompt_sha256',): '0' * 64,
            ('hidden_size',): 5376, ('max_seq_len',): 0, ('head_file',): 'head.safetensors',
            ('heads', 'desk', 'temperature'): 0, ('heads', 'urgency', 'temperature'): -1.0,
            ('heads', 'late', 'outputs'): 2, ('heads', 'urgency', 'loss'): 'cross_entropy',
            ('heads', 'desk', 'init'): 'warm', ('questions', 'late', 'options'): ['yes', 'no'],
            ('questions', 'urgency', 'options'): ['1', '2', '3', '4'],
            ('questions', 'desk', 'options'): ['billing', 'billing', 'returns'], ('calibrated',): 'yes',
        }
        for path, value in refusals.items():
            with self.subTest(path=path):
                self.assert_refused(setter(path, value))

    def test_max_seq_len_may_not_exceed_what_linden_1_serves(self):
        self.assert_refused(lambda config: config.update(max_seq_len=service.MAX_TOKENS + 1))
        for length in (8192, service.MAX_TOKENS):
            config = fixture_config()
            config['max_seq_len'] = length
            load(write_bundle(self.tmp / f'ok{length}', config))

    def test_question_names_and_heads_must_agree(self):
        def rename(config):
            config['questions']['a.b'] = config['questions'].pop('desk')
            config['heads']['a.b'] = config['heads'].pop('desk')
        self.assert_refused(rename)
        self.assert_refused(lambda config: config['heads'].pop('late'))
        self.assert_refused(lambda config: config['questions'].clear())

    def test_tensors_must_be_exactly_the_questions_finite_f32_heads(self):
        tensors = fixture_tensors()
        missing = {k: v for k, v in tensors.items() if k != 'desk.fc1.bias'}
        self.assertIn('missing', self.assert_refused(tensors=missing))
        self.assert_refused(tensors={**tensors, 'extra.alpha': np.ones(1, np.float32)})
        bad = dict(tensors)
        bad['late.fc1.weight'] = bad['late.fc1.weight'].copy()
        bad['late.fc1.weight'][0, 0] = np.nan
        self.assert_refused(tensors=bad)
        wrong = dict(tensors)
        wrong['urgency.fc2.weight'] = np.zeros((3, FIXTURE['head_hidden']), np.float32)
        self.assert_refused(tensors=wrong)

    def test_configs_must_be_strict_json(self):
        text = json.dumps(fixture_config())
        self.assert_refused(text=text.replace('"calibrated": true', '"calibrated": true, "calibrated": true'))
        self.assert_refused(text=text.replace('"temperature": 1.3', '"temperature": NaN'))
        self.assert_refused(text='[]')

    def test_the_bundle_must_be_the_published_one(self):
        published = {name: {'type': q['type'], 'options': q['options']} for name, q in FIXTURE['questions'].items()}
        load(write_bundle(self.tmp / 'ok'), {'questions': published})
        renamed = copy.deepcopy(published)
        renamed['desk']['options'] = ['billing', 'returns', 'shipping']
        self.assert_refused(adapter={'questions': renamed})

    def test_the_runtime_pins_its_own_prompt_and_revisions(self):
        self.assertEqual(decision.PROMPT_SHA256, hashlib.sha256((ROOT / 'prompt.py').read_bytes()).hexdigest())
        self.assertEqual(decision.PROMPT_SHA256, 'f8e71d4fa9d0d25476e4b93b3046f8e4e313ec71917cfa3ca4227139f5ef7e47')
        self.assertEqual(service.REVISION, 'ca21f84254e58d108e49747deefe08ceb3dfe939')


class SafetensorsTests(Case):
    def test_reader_round_trips_and_refuses_anything_but_packed_f32(self):
        path = self.tmp / 'h.safetensors'
        head_bundles.write_f32_safetensors(path, {'a': np.arange(6, dtype=np.float32).reshape(2, 3)})
        np.testing.assert_array_equal(head_bundles.read_f32_safetensors(path, 1 << 20)['a'], [[0, 1, 2], [3, 4, 5]])
        with self.assertRaises(ValueError):
            head_bundles.read_f32_safetensors(path, 10)

        def raw(header, data):
            encoded = json.dumps(header).encode()
            path.write_bytes(len(encoded).to_bytes(8, 'little') + encoded + data)
            return path

        for header, data in (({'a': {'dtype': 'F16', 'shape': [2], 'data_offsets': [0, 4]}}, b'\0' * 4),
                             ({'a': {'dtype': 'F32', 'shape': [2], 'data_offsets': [0, 8]}}, b'\0' * 12),
                             ({'a': {'dtype': 'F32', 'shape': [1], 'data_offsets': [4, 8]}}, b'\0' * 8),
                             ({'a': {'dtype': 'F32', 'shape': [3], 'data_offsets': [0, 8]}}, b'\0' * 8)):
            with self.subTest(header=header), self.assertRaises(ValueError):
                head_bundles.read_f32_safetensors(raw(header, data), 1 << 20)
        path.write_bytes((100).to_bytes(8, 'little') + b'{}')
        with self.assertRaises(ValueError):
            head_bundles.read_f32_safetensors(path, 1 << 20)


class EngineTests(Case):
    def ask(self, engine, questions=None, state='The parcel is three days late.', model=MODEL):
        return answer(engine, {'model': model, 'state': state, 'questions': questions or request_questions()})

    def test_decision_versions_answer_with_their_heads(self):
        engine, sglang, _ = self.engine()
        result = self.ask(engine)
        self.assertEqual(result['model'], MODEL)
        self.assertEqual(sglang.calls, [True])
        bundle = engine.heads.get(WORKSPACE, VERSION)
        rendered = engine.renderer.render('The parcel is three days late.', request_questions())
        for name, q in request_questions().items():
            self.assertTrue(service.valid_answer(result['answers'][name], q))
            text, keys = rendered.prompts[name]
            z = [-0.2 - 0.7 * i for i in range(len(keys))]
            self.assertEqual(result['answers'][name], bundle.heads[name].answer(q, sglang.hidden(text), z))
        self.assertGreater(result['usage']['input_tokens'], 0)
        json.dumps(result, allow_nan=False)

    def test_base_requests_do_not_ask_for_hidden_states(self):
        engine, sglang, fetch = self.engine()
        questions = {'q': {'type': 'choice', 'instructions': 'Pick', 'criteria': {'a': None, 'b': None}}}
        self.assertEqual(self.ask(engine, questions, model=service.MODEL)['model'], service.MODEL)
        self.assertEqual((sglang.calls, fetch.calls), ([False], 0))

    def test_choice_criteria_are_rendered_in_trained_order(self):
        engine, sglang, _ = self.engine()
        trained = FIXTURE['questions']['desk']['options']
        shuffled = request_questions(order=list(reversed(trained)))
        a = self.ask(engine, shuffled)
        sent = list(sglang.texts)
        b = self.ask(engine, request_questions())
        self.assertEqual(sent, sglang.texts[len(sent):])
        self.assertEqual(a['answers'], b['answers'])
        self.assertEqual(list(a['answers']['desk']['probabilities']), trained)

    def test_any_subset_of_the_trained_questions(self):
        engine, _, _ = self.engine()
        subset = {'late': request_questions()['late']}
        self.assertEqual(set(self.ask(engine, subset)['answers']), {'late'})

    def test_questions_must_match_the_trained_ones(self):
        engine, _, _ = self.engine()
        questions = request_questions()
        cases = {
            'unknown': {**questions, 'other': {'type': 'noul', 'criteria': None}},
            'type': {**questions, 'late': {'type': 'choice', 'criteria': {'true': None, 'false': None}}},
            'options': {**questions, 'desk': {'type': 'choice', 'criteria': {'billing': None, 'shipping': None}}},
            'levels': {**questions, 'urgency': {'type': 'score', 'criteria': ['low', 'high']}},
        }
        for case, asked in cases.items():
            with self.subTest(case=case), self.assertRaises(adapter.InvalidRequest) as caught:
                self.ask(engine, asked)
            if case == 'unknown':
                self.assertIn("'desk', 'late', 'urgency'", str(caught.exception))
        self.assertTrue(engine.healthy)

    def test_long_requests_prefill_the_shared_prefix_for_decision_versions_too(self):
        engine, sglang, _ = self.engine()
        self.ask(engine, state={'report': 'word ' * 3000})
        self.assertEqual((len(sglang.prefills), sglang.calls), (1, [True]))

    def test_missing_or_misshapen_hidden_states_are_engine_faults(self):
        for fake in ({'hidden': np.zeros(3, np.float32)}, {'logprobs': [float('-inf')] * 4}):
            engine, _, _ = self.engine(**fake)
            with self.subTest(fake=list(fake)), self.assertRaises(RuntimeError):
                self.ask(engine)
            self.assertFalse(engine.healthy)

    def test_hidden_states_parse_in_every_shape_sglang_returns(self):
        np.testing.assert_array_equal(service.last_hidden_state([1, 2]), [1, 2])
        np.testing.assert_array_equal(service.last_hidden_state([[1, 2]]), [1, 2])
        np.testing.assert_array_equal(service.last_hidden_state([[1, 2], [3, 4]]), [3, 4])
        for bad in (None, [], [[1, 2], [3]], [float('nan')]):
            with self.subTest(bad=bad), self.assertRaises((RuntimeError, ValueError)):
                service.last_hidden_state(bad)

    def test_sglang_is_asked_for_the_last_hidden_state_only_for_decision_versions(self):
        bodies = []

        class Session:
            def post(self, url, json, timeout):
                bodies.append(json)
                meta = {'output_token_ids_logprobs': [[[-0.1, 7], [-2.0, 8]]], 'prompt_tokens': 5}
                if json.get('return_hidden_states') == 'last':
                    meta['hidden_states'] = [[0.5, 1.5, 2.5]]
                one = {'meta_info': meta}
                return type('R', (), {'raise_for_status': lambda self: None,
                                      'json': lambda self: [one] * len(json['text'])})()

        sglang = service.SGLang('http://x', Session(), HTTPError)
        (row, tokens), = sglang.score(['p'], [[7, 8]])
        self.assertNotIn('return_hidden_states', bodies[-1])
        (row, tokens, hidden), _ = sglang.score(['p', 'q'], [[7, 8], [7, 8]], hidden=True)
        self.assertEqual(bodies[-1]['return_hidden_states'], 'last')
        self.assertEqual((row, tokens, hidden.tolist()), ([-0.1, -2.0], 5, [0.5, 1.5, 2.5]))

    def test_engine_starts_with_last_hidden_state_capture_only(self):
        command = service.sglang_command('/m', 1, 'none')
        self.assertEqual(command[command.index('--return-hidden-states-mode') + 1], 'last')
        self.assertNotIn('--enable-return-hidden-states', command)


class HeadStoreTests(Case):
    def test_versions_load_once_and_failures_are_remembered(self):
        clock = [0.0]
        engine, _, fetch = self.engine(fetch=Fetch(self.tmp / 'missing', error=OSError('down')))
        engine.heads.clock = lambda: clock[0]
        for _ in range(3):
            with self.assertRaises(head_bundles.HeadUnavailable) as caught:
                answer(engine, {'model': MODEL, 'state': 's', 'questions': request_questions()})
            self.assertFalse(caught.exception.invalid)
        self.assertEqual((fetch.calls, engine.heads.failures), (1, 1))
        clock[0] = head_bundles.FAILED_LOAD_TTL_SECONDS + 1
        fetch.error = None
        fetch.directory = write_bundle(self.tmp / VERSION)
        answer(engine, {'model': MODEL, 'state': 's', 'questions': request_questions()})
        answer(engine, {'model': MODEL, 'state': 's', 'questions': request_questions()})
        self.assertEqual((fetch.calls, engine.heads.loads, fetch.released), (2, 1, 1))
        self.assertTrue(engine.healthy)

    def test_unservable_bundles_are_invalid(self):
        config = fixture_config()
        config['serving_revision'] = '0' * 40
        engine, _, _ = self.engine(fetch=Fetch(write_bundle(self.tmp / 'bad', config)))
        with self.assertRaises(head_bundles.HeadUnavailable) as caught:
            engine.probe(WORKSPACE, VERSION)
        self.assertTrue(caught.exception.invalid)

    def test_the_lru_is_bounded_by_bytes(self):
        store = head_bundles.HeadStore(lambda w, v: v, lambda found: found, capacity_bytes=10, size=lambda head: 4)
        for version in 'abc':
            store.get('w', version)
        self.assertEqual((list(store.heads), store.bytes, store.evictions), ([('w', 'b'), ('w', 'c')], 8, 1))
        store.get('w', 'b')
        store.get('w', 'd')
        self.assertEqual(list(store.heads), [('w', 'b'), ('w', 'd')])

    def test_a_runtime_without_decision_versions_answers_503(self):
        tokenizer = Tokenizer()
        engine = service.Engine(prompt.Renderer(tokenizer), FakeSGLang(tokenizer, 8), lambda: True)
        with self.assertRaises(head_bundles.HeadUnavailable):
            answer(engine, {'model': MODEL, 'state': 's', 'questions': request_questions()})
        with self.assertRaises(adapter.InvalidRequest):
            answer(engine, {'model': 'org/name', 'state': 's', 'questions': request_questions()})


class FetcherBase(Case):
    """The grant path end to end through lora/artifacts.py, with the grant and the download faked."""

    def setUp(self):
        super().setUp()
        sys.path.insert(0, str(LORA))
        import artifacts
        from fixtures import grad_bundle

        self.artifacts = artifacts
        source = write_bundle(self.tmp / 'source')
        files = {name: (source / name).read_bytes() for name in decision.PAYLOAD}
        # A real bundle's head is several MB: past the 1 MiB the extractor allows for metadata files.
        big = fixture_tensors()
        big['desk.pad'] = np.zeros(300_000, np.float32)
        head_bundles.write_f32_safetensors(self.tmp / 'big.safetensors', big)
        files[decision.HEAD_FILE] = (self.tmp / 'big.safetensors').read_bytes()
        self.archive = grad_bundle(files, adapter_format='decision_bundle', manifest={'format_version': 3})
        self.served = None  # What the fake download writes, when not the archive
        self.downloads = 0

    def fetcher(self, size=None, adapter_format='decision_bundle', max_bytes=decision.MAX_BUNDLE_BYTES, grant=None):
        digest = hashlib.sha256(self.archive).hexdigest()
        grant = grant or {'version': {'id': VERSION, 'name': VERSION, 'adapter': {
            'format': adapter_format, 'sha256': digest, 'size_bytes': size or len(self.archive)}}}

        class Grants:
            @staticmethod
            def resolver(url):
                return lambda name, workspace_id, deadline=None: grant

        test = self

        class Artifacts:
            def __getattr__(self, name):
                return getattr(test.artifacts, name)

            @staticmethod
            def download(spec, destination, allowed_hosts, deadline):
                test.downloads += 1
                destination.write_bytes(test.archive if test.served is None else test.served)

        return head_bundles.bundle_fetcher('http://127.0.0.1:3004', self.tmp / 'cache', frozenset(),
                                           adapter_format='decision_bundle', payload=decision.PAYLOAD,
                                           max_bytes=max_bytes, deadline_seconds=30, keep=2,
                                           artifacts=Artifacts(), grants=Grants())



class FetcherTests(FetcherBase):
    def test_bundles_come_through_the_grant_path_and_stay_on_disk(self):
        fetch = self.fetcher()
        directory, _ = fetch(WORKSPACE, VERSION)
        self.assertEqual(sorted(p.name for p in directory.iterdir()),
                         ['.verified.json', decision.CONFIG_FILE, decision.HEAD_FILE])
        fetch.release((directory, None))
        again, _ = fetch(WORKSPACE, VERSION)
        self.assertEqual((again, self.downloads), (directory, 1))
        fetch.release((again, None))
        with self.assertRaises(ValueError):  # the padded head has a tensor no question owns
            load(directory)

    def test_oversized_or_foreign_grants_are_refused_before_download(self):
        for fetch in (self.fetcher(max_bytes=100), self.fetcher(adapter_format='router_bundle')):
            with self.assertRaises(ValueError):
                fetch(WORKSPACE, VERSION)
        self.assertEqual(self.downloads, 0)

    def test_other_formats_keep_their_manifest_versions(self):
        self.assertEqual(self.artifacts.GRAD_FORMAT_VERSIONS_BY_FORMAT.get('peft_lora', self.artifacts.GRAD_FORMAT_VERSIONS),
                         (1, 2))


class HttpTests(Case):
    def call(self, app, path, body=None, method='POST'):
        raw = json.dumps(body).encode() if body is not None else b''
        events = [{'type': 'http.request', 'body': raw, 'more_body': False}]
        sent = []

        async def receive():
            return events.pop(0) if events else {'type': 'http.disconnect'}

        async def send(message):
            sent.append(message)

        headers = [(b'content-type', b'application/json'), (b'content-length', str(len(raw)).encode())]
        asyncio.run(app({'type': 'http', 'path': path, 'method': method, 'headers': headers}, receive, send))
        payload = sent[1]['body']
        return sent[0]['status'], (json.loads(payload) if path != '/metrics' else payload.decode())

    def test_decision_requests_round_trip(self):
        engine, _, _ = self.engine()
        app = service.RuntimeApp(engine)
        status, result = self.call(app, '/v1/systemone', {'model': MODEL, 'state': {'ticket': 'Late parcel'},
                                                          'questions': request_questions(), 'priority': 10})
        self.assertEqual((status, result['model'], set(result['answers'])), (200, MODEL, set(FIXTURE['questions'])))
        status, _ = self.call(app, '/v1/systemone', {'model': 'org/name', 'state': 's', 'questions': request_questions()})
        self.assertEqual(status, 422)
        status, result = self.call(app, '/v1/systemone', {'model': MODEL, 'state': 's', 'questions': {
            'other': {'type': 'noul'}}})
        self.assertEqual(status, 422)
        self.assertIn('this model answers', result['error']['message'])
        self.assertEqual(app.slot.used, 0)

    def test_unloadable_versions_answer_503_and_keep_the_runtime_healthy(self):
        engine, _, _ = self.engine(fetch=Fetch(None, error=OSError('down')))
        app = service.RuntimeApp(engine)
        status, _ = self.call(app, '/v1/systemone', {'model': MODEL, 'state': 's', 'questions': request_questions()})
        self.assertEqual(status, 503)
        self.assertTrue(engine.healthy)
        status, _ = self.call(app, '/health', method='GET')
        self.assertEqual(status, 200)

    def test_probe_follows_the_adapter_loader_contract(self):
        engine, sglang, _ = self.engine()
        app = service.RuntimeApp(engine)
        status, body = self.call(app, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE})
        self.assertEqual((status, body), (200, {'ready': True}))
        self.assertEqual(sglang.calls, [True])
        self.assertEqual(self.call(app, '/internal/adapters/probe', {'name': 'x', 'workspace_id': WORKSPACE}),
                         (422, {'error': 'invalid_adapter'}))
        config = fixture_config()
        config['prompt_sha256'] = '1' * 64
        invalid = service.RuntimeApp(self.engine(fetch=Fetch(write_bundle(self.tmp / 'bad', config)))[0])
        self.assertEqual(self.call(invalid, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE}),
                         (422, {'error': 'invalid_adapter'}))
        down = service.RuntimeApp(self.engine(fetch=Fetch(None, error=OSError('down')))[0])
        self.assertEqual(self.call(down, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE}),
                         (503, {'error': 'adapter_unavailable'}))
        broken = service.RuntimeApp(self.engine(hidden=np.zeros(2, np.float32))[0])
        self.assertEqual(self.call(broken, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE}),
                         (503, {'error': 'preparation_failed'}))
        for each in (app, invalid, down, broken):
            self.assertEqual(each.slot.used, 0)

    def test_probe_requires_the_token(self):
        engine, _, _ = self.engine()
        app = service.RuntimeApp(engine, token=b'secret')
        status, _ = self.call(app, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE})
        self.assertEqual(status, 401)

    def test_metrics_report_decision_versions(self):
        engine, _, _ = self.engine()
        app = service.RuntimeApp(engine)
        self.call(app, '/v1/systemone', {'model': MODEL, 'state': 's', 'questions': request_questions()})
        _, text = self.call(app, '/metrics', method='GET')
        for line in ('linden_decision_requests_total 1', 'linden_decision_versions 1',
                     'linden_decision_head_loads_total 1', 'linden_decision_head_load_failures_total 0', 'kev_busy 0'):
            self.assertIn(line, text)


class PoisonTests(Case):
    """A bad head is the version's failure, never the runtime's (review blocker)."""

    def poisoned(self):
        def loader(found):
            bundle = load(*found)
            # Finite at load, non-finite at serving time: alpha * base overflows.
            heads = dict(bundle.heads)
            heads['late'] = dataclasses.replace(heads['late'], alpha=np.float32(np.inf))
            return dataclasses.replace(bundle, heads=heads)

        engine, sglang, fetch = self.engine()
        engine.heads.loader = loader
        return engine, sglang, fetch

    def test_huge_or_large_weights_are_refused_at_load(self):
        for value in (3e38, 2e4):
            tensors = fixture_tensors()
            tensors['desk.fc1.weight'] = np.full_like(tensors['desk.fc1.weight'], value)
            with self.subTest(value=value), self.assertRaises(ValueError):
                load(write_bundle(self.tmp / f'b{value:g}', tensors=tensors))

    def test_a_poisoned_version_answers_503_and_linden_1_keeps_serving(self):
        engine, _, fetch = self.poisoned()
        app = service.RuntimeApp(engine)
        status, body = HttpTests.call(self, app, '/v1/systemone',
                                      {'model': MODEL, 'state': 's', 'questions': request_questions()})
        self.assertEqual(status, 503)
        self.assertTrue(engine.healthy)
        self.assertEqual(HttpTests.call(self, app, '/health', method='GET')[0], 200)
        base = {'model': service.MODEL, 'state': 'The parcel is late.',
                'questions': {'late': {'type': 'noul', 'instructions': 'Is it late?'}}}
        status, body = HttpTests.call(self, app, '/v1/systemone', base)
        self.assertEqual((status, body['model']), (200, service.MODEL))
        # Negative-cached: answered at once, without another fetch.
        status, _ = HttpTests.call(self, app, '/v1/systemone', {'model': MODEL, 'state': 's',
                                                                'questions': request_questions()})
        self.assertEqual((status, fetch.calls, engine.heads.peek(WORKSPACE, VERSION)), (503, 1, None))
        self.assertEqual(app.slot.used, 0)

    def test_a_poisoned_version_fails_qualification_as_invalid(self):
        engine, _, _ = self.poisoned()
        app = service.RuntimeApp(engine)
        self.assertEqual(HttpTests.call(self, app, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE}),
                         (422, {'error': 'invalid_adapter'}))
        self.assertTrue(engine.healthy)

    def test_an_answer_the_gateway_would_refuse_is_the_versions_failure(self):
        engine, _, _ = self.engine()
        original = decision.Head.answer
        decision.Head.answer = lambda self, question, h, z: {'type': 'noul', 'noul': 2.0}
        try:
            with self.assertRaises(head_bundles.HeadUnavailable) as caught:
                answer(engine, {'model': MODEL, 'state': 's', 'questions': request_questions()})
        finally:
            decision.Head.answer = original
        self.assertTrue(caught.exception.invalid)
        self.assertTrue(engine.healthy)


class FullSetRenderingTests(Case):
    """Contract update 1.1: every trained question is rendered, in bundle order; only requested ones are sent."""

    def prompts(self, questions, state):
        engine, sglang, _ = self.engine()
        answer(engine, {'model': MODEL, 'state': state, 'questions': questions})
        return dict(zip(questions, sglang.texts))

    def test_subsets_and_reorders_get_the_full_set_prompts(self):
        full = request_questions()
        trained_order = FIXTURE['questions']['desk']['options']
        for state in ('The parcel is three days late.', {'report': 'word ' * (prompt.READ_TWICE_MAX_TOKENS + 500)}):
            reference = self.prompts(full, state)
            reordered = {name: full[name] for name in reversed(list(full))}
            reordered['desk'] = request_questions(order=list(reversed(trained_order)))['desk']
            cases = {'reordered': reordered, 'late': {'late': full['late']},
                     'urgency, desk': {'urgency': full['urgency'], 'desk': full['desk']}}
            for case, asked in cases.items():
                with self.subTest(case=case, long=not isinstance(state, str)):
                    got = self.prompts(asked, state)
                    self.assertEqual(set(got), set(asked))
                    for name, text in got.items():
                        self.assertEqual(text, reference[name])

    def test_questions_not_sent_use_their_trained_definition(self):
        state = {'report': 'word ' * (prompt.READ_TWICE_MAX_TOKENS + 500)}
        text = self.prompts({'late': request_questions()['late']}, state)['late']
        # The header lists every trained question's stem, in bundle order.
        header = prompt.HEADER + '\n'.join(f'- About {name}?' for name in FIXTURE['questions'])
        self.assertIn(header, text)

    def test_the_requests_wording_is_used_for_the_questions_it_sends(self):
        state = 'The parcel is three days late.'
        reworded = dict(request_questions())
        reworded['late'] = {**reworded['late'], 'instructions': 'Has the delivery date passed?'}
        text = self.prompts(reworded, state)['late']
        self.assertIn('Question: Has the delivery date passed?', text)
        self.assertNotIn('Question: About late?', text)


class LoadSlotTests(Case):
    def blocking_fetch(self, started, release):
        directory = write_bundle(self.tmp / VERSION)

        def fetch(workspace_id, version_id):
            started.set()
            release.wait(5)
            return directory, None
        return fetch

    def test_cold_loads_are_bounded_and_do_not_hold_request_slots(self):
        import threading

        started, release = threading.Event(), threading.Event()
        engine, _, _ = self.engine()
        engine.heads.fetch = self.blocking_fetch(started, release)
        engine.heads.load_slots = threading.BoundedSemaphore(1)
        app = service.RuntimeApp(engine, active_requests=1)
        app.slot.acquire(blocking=False)  # what kev_http's admission takes for this request
        result = {}
        worker = threading.Thread(target=lambda: result.setdefault('out', app.work(
            {'model': MODEL, 'state': 's', 'questions': request_questions()})))
        worker.start()
        self.assertTrue(started.wait(5))
        # The cold load holds no request slot: linden-1 is admitted meanwhile.
        self.assertEqual(app.slot.used, 0)
        self.assertTrue(app.slot.acquire(blocking=False))
        base = answer(engine, {'model': service.MODEL, 'state': 's',
                              'questions': {'q': {'type': 'noul', 'instructions': 'Late?'}}})
        self.assertEqual(base['model'], service.MODEL)
        app.slot.release()
        # Another version's cold load waits for a load slot: 503 with Retry-After, not a queued request.
        other = '0b3c6f1e-6a43-4bd4-9a39-6d6f0c2f8a11/77777777-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
        with self.assertRaises(head_bundles.HeadUnavailable) as caught:
            engine.bundle(other)
        self.assertEqual((caught.exception.retry_after, caught.exception.invalid), (2, False))
        release.set()
        worker.join(5)
        self.assertEqual(set(result['out']['answers']), set(FIXTURE['questions']))
        self.assertEqual(app.slot.used, 0)

    def test_requests_never_wait_on_another_requests_load(self):
        import threading
        import time

        started, release = threading.Event(), threading.Event()
        engine, _, _ = self.engine()
        engine.heads.fetch = self.blocking_fetch(started, release)
        app = service.RuntimeApp(engine)
        request = {'model': MODEL, 'state': 's', 'questions': request_questions()}
        result = {}
        app.slot.acquire(blocking=False)
        loader = threading.Thread(target=lambda: result.setdefault('out', app.work(dict(request))))
        loader.start()
        self.assertTrue(started.wait(5))
        # Thirty more requests for the version being loaded: each is answered at once, holding nothing.
        began = time.monotonic()
        for _ in range(30):
            app.slot.acquire(blocking=False)
            with self.assertRaises(head_bundles.HeadUnavailable) as caught:
                app.work(dict(request))
            self.assertEqual((caught.exception.retry_after, caught.exception.invalid), (2, False))
        self.assertLess(time.monotonic() - began, 1.0)
        self.assertEqual((app.slot.used, engine.heads.failures), (0, 0))
        self.assertEqual(engine.heads.loading[(WORKSPACE, VERSION)].refs, 1)  # only the loader holds the gate
        # Qualification of the same version meanwhile is retried later too.
        status, body = HttpTests.call(self, app, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE})
        self.assertEqual((status, body), (503, {'error': 'capacity_unavailable'}))
        release.set()
        loader.join(5)
        self.assertEqual(set(result['out']['answers']), set(FIXTURE['questions']))
        # Once loaded, the version answers without any wait.
        app.slot.acquire(blocking=False)
        self.assertEqual(app.work(dict(request))['model'], MODEL)
        self.assertEqual((app.slot.used, engine.heads.loads), (0, 1))

    def test_busy_loads_answer_503_with_retry_after(self):
        import threading

        engine, _, _ = self.engine()
        engine.heads.load_slots = threading.BoundedSemaphore(1)
        engine.heads.load_slots.acquire()
        app = service.RuntimeApp(engine)
        raw = json.dumps({'model': MODEL, 'state': 's', 'questions': request_questions()}).encode()
        sent = []

        async def receive():
            return {'type': 'http.request', 'body': raw, 'more_body': False}

        async def send(message):
            sent.append(message)

        headers = [(b'content-type', b'application/json'), (b'content-length', str(len(raw)).encode())]
        asyncio.run(app({'type': 'http', 'path': '/v1/systemone', 'method': 'POST', 'headers': headers}, receive, send))
        self.assertEqual(sent[0]['status'], 503)
        self.assertIn((b'retry-after', b'2'), sent[0]['headers'])
        self.assertEqual(app.slot.used, 0)
        status, body = HttpTests.call(self, app, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE})
        self.assertEqual((status, body), (503, {'error': 'capacity_unavailable'}))


class FetchFailureTests(FetcherBase):
    """Transport and integrity failures are retryable (503), never "invalid" (retrain)."""

    def store(self, fetch):
        return head_bundles.HeadStore(fetch, lambda found: load(*found), 1 << 30)

    def test_a_truncated_download_is_unavailable(self):
        fetch = self.fetcher()
        self.served = self.archive[: len(self.archive) // 2]
        with self.assertRaises(head_bundles.HeadUnavailable) as caught:
            self.store(fetch).get(WORKSPACE, VERSION)
        self.assertFalse(caught.exception.invalid)

    def test_a_verified_but_unreadable_archive_is_invalid(self):
        import gzip

        for archive in (b'not a gzip archive' * 10, gzip.compress(b'not a tar archive' * 10),
                        gzip.compress(self.archive)[:-40]):
            self.archive = archive  # the grant's digest and size match these bytes
            with self.subTest(size=len(archive)), self.assertRaises(head_bundles.HeadUnavailable) as caught:
                self.store(self.fetcher()).get(WORKSPACE, VERSION)
            self.assertTrue(caught.exception.invalid)

    def test_malformed_grants_are_unavailable_and_foreign_formats_invalid(self):
        for grant, invalid in (({'version': {'id': VERSION, 'name': VERSION}}, False),
                               ({'version': {'id': VERSION, 'name': VERSION, 'adapter': {'format': 'decision_bundle',
                                                                                          'size_bytes': 10}}}, False),
                               ({'version': {'id': VERSION, 'name': VERSION, 'adapter': {
                                   'format': 'peft_lora', 'size_bytes': 10, 'sha256': '0' * 64}}}, True)):
            fetch = self.fetcher(grant=grant)
            with self.subTest(grant=grant), self.assertRaises(head_bundles.HeadUnavailable) as caught:
                self.store(fetch).get(WORKSPACE, VERSION)
            self.assertEqual(caught.exception.invalid, invalid)

    def test_grant_values_never_name_a_path_outside_the_cache(self):
        good = hashlib.sha256(self.archive).hexdigest()
        victim = self.tmp / 'victim'
        bad = [('sha256', '../../../../' + str(victim)), ('sha256', good.upper()), ('sha256', good[:63]),
               ('sha256', good + '/..'), ('sha256', 7), ('id', '../' + VERSION), ('id', VERSION.upper())]
        for field, value in bad:
            adapter = {'format': 'decision_bundle', 'size_bytes': len(self.archive), 'sha256': good}
            version = {'id': VERSION, 'name': VERSION, 'adapter': adapter}
            (adapter if field == 'sha256' else version)[field] = value
            with self.subTest(field=field, value=value), self.assertRaises(head_bundles.HeadUnavailable) as caught:
                self.store(self.fetcher(grant={'version': version})).get(WORKSPACE, VERSION)
            self.assertFalse(caught.exception.invalid)  # a malformed grant is retryable, not a bad bundle
        self.assertEqual(self.downloads, 0)
        self.assertFalse(victim.exists())
        self.assertEqual([p.name for p in (self.tmp / 'cache').iterdir()], [])
        with self.assertRaises(ValueError):
            head_bundles.local_fetcher(self.tmp)(WORKSPACE, '../' + VERSION)

    def test_long_configs_fit_their_own_limit(self):
        from fixtures import grad_bundle

        config = fixture_config()
        config['questions']['desk']['instructions'] = 'x' * (2 * 1024 * 1024)
        files = {decision.CONFIG_FILE: json.dumps(config).encode(),
                 decision.HEAD_FILE: (write_bundle(self.tmp / 'src') / decision.HEAD_FILE).read_bytes()}
        self.archive = grad_bundle(files, adapter_format='decision_bundle', manifest={'format_version': 3})
        directory, _ = self.fetcher()(WORKSPACE, VERSION)
        self.assertEqual(load(directory).heads['desk'].definition['instructions'], 'x' * (2 * 1024 * 1024))
        config['questions']['desk']['instructions'] = 'x' * (5 * 1024 * 1024)
        files[decision.CONFIG_FILE] = json.dumps(config).encode()
        self.archive = grad_bundle(files, adapter_format='decision_bundle', manifest={'format_version': 3})
        with self.assertRaises(ValueError):
            self.fetcher()(WORKSPACE, VERSION)


class PinnedBundleTests(Case):
    def test_the_answer_path_never_fetches(self):
        engine, sglang, fetch = self.engine()
        with self.assertRaises(head_bundles.HeadUnavailable) as caught:
            engine.answer({'model': MODEL, 'state': 's', 'questions': request_questions()})
        self.assertEqual((caught.exception.retry_after, caught.exception.invalid, fetch.calls, sglang.calls),
                         (2, False, 0, []))

    def test_a_bundle_evicted_after_the_check_is_still_served_from_the_request(self):
        engine, _, fetch = self.engine()
        app = service.RuntimeApp(engine)
        request = {'model': MODEL, 'state': 's', 'questions': request_questions()}
        bundle = engine.bundle(MODEL)
        original = engine.warm_bundle

        def evicting(model):
            pinned = original(model)
            engine.heads.heads.clear()  # evicted right after the check
            return pinned
        engine.warm_bundle = evicting
        app.slot.acquire(blocking=False)
        self.assertEqual(app.work(dict(request))['model'], MODEL)
        self.assertEqual((fetch.calls, engine.heads.peek(WORKSPACE, VERSION), app.slot.used), (1, None, 0))
        self.assertIs(original(MODEL), None)
        del bundle


    def test_qualification_probes_the_bundle_it_loaded(self):
        engine, _, fetch = self.engine()
        app = service.RuntimeApp(engine)
        original = engine.bundle

        def evicting(model):
            loaded = original(model)
            engine.heads.heads.clear()  # evicted by other loads before the canary runs
            return loaded
        engine.bundle = evicting
        status, body = HttpTests.call(self, app, '/internal/adapters/probe', {'name': VERSION, 'workspace_id': WORKSPACE})
        self.assertEqual((status, body, fetch.calls, app.slot.used), (200, {'ready': True}, 1, 0))


class DiskCacheTests(Case):
    def test_abandoned_staging_is_removed_and_counts_toward_the_byte_limit(self):
        root = self.tmp / 'cache'
        root.mkdir()
        crashed = root / f'{VERSION}-{"0" * 64}.partial'
        crashed.mkdir()
        (crashed / 'archive.tar.gz').write_bytes(b'x' * 1000)
        for i, name in enumerate(('old', 'new')):
            (root / name).mkdir()
            (root / name / 'head').write_bytes(b'x' * 400)
            os.utime(root / name, (i, i))
        cache = head_bundles.BundleCache(root, keep=10, max_bytes=1000)
        cache.prune()  # what the fetcher does at startup
        self.assertEqual(sorted(p.name for p in root.iterdir()), ['new', 'old'])
        # A staging directory this process owns survives pruning, and its bytes push older bundles out.
        owned = root / 'live.partial'
        cache.stage(owned)
        owned.mkdir()
        (owned / 'archive.tar.gz').write_bytes(b'x' * 500)
        cache.prune()
        self.assertEqual(sorted(p.name for p in root.iterdir()), ['live.partial', 'new'])
        cache.unstage(owned)
        cache.prune()
        self.assertEqual(sorted(p.name for p in root.iterdir()), ['new'])

    def test_the_fetcher_prunes_crashed_staging_at_startup(self):
        root = self.tmp / 'cache'
        (root / 'crashed.partial').mkdir(parents=True)

        class Grants:
            @staticmethod
            def resolver(url):
                return None
        head_bundles.bundle_fetcher('http://127.0.0.1:3004', root, frozenset(), adapter_format='decision_bundle',
                                    payload=decision.PAYLOAD, max_bytes=1, deadline_seconds=1, artifacts=object(),
                                    grants=Grants())
        self.assertEqual(list(root.iterdir()), [])


if __name__ == '__main__':
    unittest.main()

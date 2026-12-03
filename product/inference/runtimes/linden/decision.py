"""Published decision models on linden-1: grad's ``decision_bundle`` format version 3 (frozen linden-1 heads).

A decision version is one residual MLP head per trained question on frozen linden-1. For a question prompt
rendered exactly as linden-1 renders it (``prompt.py``), ``h`` is linden-1's final post-norm hidden state at the
prompt's last token and ``z`` its option-label log probabilities, and the answer is::

    base   = z[:K] (choice, score) | z[0] - z[1] (noul)
    logits = alpha * base + fc2(gelu_erf(fc1(layer_norm(h, eps))))
    choice: p = softmax(logits / T); choice = argmax; confidence as linden-1
    noul:   noul = sigmoid(logits[0] / T)
    score:  p = softmax(logits / T); score = sum(i * p_i); confidence as linden-1

Prompts are rendered with every trained question, in bundle order: a question the request sends uses the request's
definition, the others their trained one, choice criteria in trained option order. Only the requested questions'
prompts go to the engine. This is exactly how grad renders training records, so a request gets the training-time
prompt for each question whatever subset or order it asks (contract update 1).

The trainer reads ``z`` as logits; the runtime's log probabilities differ by one constant per prompt, which
cancels in the softmax and in ``z_true - z_false``. The head runs in float32 (numpy); probabilities are
computed in float64 from its logits. The contract is grad's ``docs/ARTIFACT_FORMATS.md`` (``decision_bundle``).
"""
from __future__ import annotations

import dataclasses
import hashlib
import json
import math
from pathlib import Path
import re

import numpy as np

import prompt

FORMAT = 'decision_bundle'
FORMAT_VERSION = 3
CONFIG_FILE = 'decision_config.json'
HEAD_FILE = 'decision_head.safetensors'
PAYLOAD = (CONFIG_FILE, HEAD_FILE)
# The BF16 commit of gradiated/linden-1 (its bf16 branch) grad extracts training features with. A bundle trained on
# any other weights is refused.
FEATURE_REVISION = 'eba925a94f6308f486334be5669399bd620f8fce'
PROMPT_FORMAT = 'linden@1'
# SHA-256 of this runtime's prompt.py: a bundle rendered with any other prompt code is refused.
PROMPT_SHA256 = hashlib.sha256((Path(__file__).resolve().parent / 'prompt.py').read_bytes()).hexdigest()
KINDS = ('choice', 'noul', 'score')
LOSSES = {'choice': 'cross_entropy', 'noul': 'bce_with_logits', 'score': 'ce_emd'}
INITS = ('residual', 'cold')
MAX_NAME = 200
MAX_HEAD_HIDDEN = 4096
# One question's head on linden-1 is about 5.5 MB (fc1 is 256 x 5,376 F32); 64 questions fit in 360 MB.
MAX_QUESTIONS = 64
MAX_BUNDLE_BYTES = 512 * 1024 * 1024
# Every head tensor must be finite and at most this large in magnitude (grad refuses to export anything else).
MAX_ABS_WEIGHT = 1e4
UUID = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
RUNTIME_NAME = re.compile(rf'^({UUID})/({UUID})$')
UUID_RE = re.compile(rf'^{UUID}$')


@dataclasses.dataclass(frozen=True)
class Serving:
    """What a bundle must have been trained for to run here."""

    repository: str
    revision: str  # the checkpoint this runtime serves (the bundle's serving_revision)
    hidden_size: int
    max_tokens: int


class HeadError(Exception):
    """A head produced an unusable answer: a failure of that version, never of the engine."""


@dataclasses.dataclass(frozen=True)
class Head:
    """One question's trained head: its options in trained order, its trained definition and float32 weights."""

    kind: str
    options: tuple
    temperature: float
    eps: float
    alpha: np.float32
    norm_weight: np.ndarray
    norm_bias: np.ndarray
    fc1_weight: np.ndarray
    fc1_bias: np.ndarray
    fc2_weight: np.ndarray
    fc2_bias: np.ndarray
    # The trained question as linden-1 is asked it: {type, instructions?, criteria in trained option order}.
    definition: dict = dataclasses.field(default=None)

    @property
    def outputs(self):
        return 1 if self.kind == 'noul' else len(self.options)

    def logits(self, h, z):
        """The head's logits ([K], float32) from h ([hidden]) and the option-label log probabilities z."""
        h = np.asarray(h, dtype=np.float32)
        z = np.asarray(z, dtype=np.float32)
        base = z[:1] - z[1:2] if self.kind == 'noul' else z[:self.outputs]
        centered = h - h.mean(dtype=np.float32)
        variance = (centered * centered).mean(dtype=np.float32)
        x = centered / np.sqrt(variance + np.float32(self.eps)) * self.norm_weight + self.norm_bias
        x = self.fc1_weight @ x + self.fc1_bias
        x = np.float32(0.5) * x * (np.float32(1) + _erf(x * np.float32(1 / math.sqrt(2))))
        return self.alpha * base + (self.fc2_weight @ x + self.fc2_bias)

    def answer(self, question, h, z):
        """The SystemOne answer, with exactly linden-1's fields (prompt.answer); ``question`` is the request's."""
        logits = [float(v) for v in self.logits(h, z)]
        if not all(math.isfinite(v) for v in logits):
            raise HeadError('decision head produced non-finite logits')
        if self.kind == 'noul':
            return {'type': 'noul', 'noul': _sigmoid(logits[0] / self.temperature)}
        probabilities = prompt.softmax(logits, self.temperature)
        dist = dict(zip(self.options, probabilities))
        confidence = prompt.confidence(probabilities)
        if self.kind == 'score':
            return {'type': 'score', 'score': math.fsum(i * p for i, p in enumerate(probabilities)),
                    'legend': prompt.legend(question), 'confidence': confidence, 'probabilities': dist}
        return {'type': 'choice', 'choice': max(dist, key=dist.__getitem__), 'confidence': confidence,
                'probabilities': dist}


def _erf(x):
    return np.fromiter((math.erf(v) for v in x.tolist()), dtype=np.float32, count=x.shape[0])


def _sigmoid(x):
    if x >= 0:
        return 1.0 / (1.0 + math.exp(-x))
    e = math.exp(x)
    return e / (1.0 + e)


@dataclasses.dataclass(frozen=True)
class Bundle:
    """A published decision version: its config and one head per trained question."""

    config: dict
    heads: dict  # question name -> Head, in the config's order
    nbytes: int

    @property
    def hidden_size(self):
        return int(self.config['hidden_size'])

    def render_set(self, bound):
        """Every trained question in bundle order, as rendered: the request's (bound) definition where it sends one,
        else the trained one. ``bound`` comes from :meth:`bind`."""
        return {name: bound.get(name, head.definition) for name, head in self.heads.items()}

    def bind(self, questions):
        """The request's questions checked against the trained ones and with criteria in trained option order,
        ready to render. Instructions and criteria text are used as sent."""
        unknown = [name for name in questions if name not in self.heads]
        if unknown:
            raise ValueError(f"unknown question {', '.join(map(repr, unknown))}: this model answers "
                             f"{', '.join(map(repr, self.heads))}")
        bound = {}
        for name, question in questions.items():
            head = self.heads[name]
            kind, criteria = question.get('type'), question.get('criteria')
            if kind != head.kind:
                raise ValueError(f'question {name!r} is a {head.kind} question')
            if kind == 'choice':
                if not isinstance(criteria, dict) or set(criteria) != set(head.options):
                    raise ValueError(f"question {name!r} takes exactly the options "
                                     f"{', '.join(map(repr, head.options))}")
                question = {**question, 'criteria': {key: criteria[key] for key in head.options}}
            elif kind == 'score':
                if not isinstance(criteria, list) or len(criteria) != len(head.options):
                    raise ValueError(f'question {name!r} takes {len(head.options)} score levels')
            bound[name] = question
        return bound

    def probe_questions(self):
        """Every trained question with its trained definition: a qualification canary."""
        return {name: dict(head.definition) for name, head in self.heads.items()}


def _problem(condition, message, problems):
    if not condition:
        problems.append(message)


def _positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def check_config(cfg, serving):
    """The bundle must be a frozen linden-1 head trained for exactly this runtime. -> {name: (kind, options)}"""
    problems = []
    _problem(cfg.get('format') == FORMAT and cfg.get('format_version') == FORMAT_VERSION
             and type(cfg.get('format_version')) is int,
             f'not a {FORMAT} config of format version {FORMAT_VERSION}', problems)
    _problem(cfg.get('base_model') == serving.repository and cfg.get('base_model_repo') == serving.repository,
             f'not trained on {serving.repository}', problems)
    _problem(cfg.get('base_model_revision') == FEATURE_REVISION,
             f'trained on revision {cfg.get("base_model_revision")!r}, not {FEATURE_REVISION}', problems)
    _problem(cfg.get('serving_revision') == serving.revision,
             f'serving_revision {cfg.get("serving_revision")!r} is not this runtime\'s {serving.revision}', problems)
    _problem(isinstance(cfg.get('adapter'), dict) and cfg['adapter'].get('kind') == 'frozen_head',
             'adapter kind is not frozen_head', problems)
    head = cfg.get('head')
    hidden = head.get('hidden') if isinstance(head, dict) else None
    _problem(isinstance(head, dict) and head.get('kind') == 'residual_mlp' and head.get('activation') == 'gelu_erf'
             and type(hidden) is int and 0 < hidden <= MAX_HEAD_HIDDEN and _positive(head.get('layer_norm_eps'))
             and head.get('layer_norm_eps') < 1,
             'head must be a residual_mlp with gelu_erf, a positive hidden width and layer_norm_eps', problems)
    _problem(cfg.get('pooling') == 'answer_token', 'pooling is not answer_token', problems)
    _problem(cfg.get('prompt_format') == PROMPT_FORMAT and cfg.get('prompt_sha256') == PROMPT_SHA256,
             f'prompt is not this runtime\'s {PROMPT_FORMAT} (prompt.py sha256 {PROMPT_SHA256})', problems)
    _problem(cfg.get('hidden_size') == serving.hidden_size and type(cfg.get('hidden_size')) is int,
             f'hidden_size {cfg.get("hidden_size")!r} is not {serving.hidden_size}', problems)
    length = cfg.get('max_seq_len')
    _problem(type(length) is int and length > 0, 'max_seq_len must be a positive integer', problems)
    _problem(cfg.get('head_file') == HEAD_FILE, f'head_file is not {HEAD_FILE}', problems)
    _problem(type(cfg.get('calibrated')) is bool, 'calibrated must be a boolean', problems)
    questions, heads = cfg.get('questions'), cfg.get('heads')
    trained = {}
    if (not isinstance(questions, dict) or not 1 <= len(questions) <= MAX_QUESTIONS or not isinstance(heads, dict)
            or set(heads) != set(questions)):
        problems.append(f'questions and heads must name the same 1 to {MAX_QUESTIONS} questions')
    else:
        for name, question in questions.items():
            trained[name] = _check_question(name, question, heads[name], problems)
    if problems:
        raise ValueError('; '.join(problems))
    return trained


def _check_question(name, question, head, problems):
    if not isinstance(name, str) or not 0 < len(name) <= MAX_NAME or '.' in name:
        problems.append(f'question name {name!r} must be 1 to {MAX_NAME} characters without "."')
        return None
    if not isinstance(question, dict) or question.get('type') not in KINDS:
        problems.append(f'question {name!r} needs a type of {", ".join(KINDS)}')
        return None
    kind, options = question['type'], question.get('options')
    if (not isinstance(options, list) or len(set(map(str, options))) != len(options)
            or not all(isinstance(o, str) and o for o in options)):
        problems.append(f'question {name!r} needs distinct option names')
        return None
    if kind == 'noul' and options != ['true', 'false']:
        problems.append(f'noul question {name!r} must have the options ["true", "false"]')
    elif kind == 'score' and (options != [str(i) for i in range(len(options))] or not 2 <= len(options) <= prompt.MAX_OPTIONS):
        problems.append(f'score question {name!r} must have the options "0".."K-1", 2 to {prompt.MAX_OPTIONS}')
    elif kind == 'choice' and not 2 <= len(options) <= prompt.MAX_OPTIONS:
        problems.append(f'choice question {name!r} must have 2 to {prompt.MAX_OPTIONS} options')
    criteria = question.get('criteria')
    if kind == 'choice':
        valid = isinstance(criteria, dict) and list(criteria) == list(options)
    elif kind == 'score':
        valid = isinstance(criteria, list) and len(criteria) == len(options)
    else:
        valid = criteria is None or (isinstance(criteria, dict) and not set(criteria) - {'true', 'false'})
    if not valid:
        problems.append(f'question {name!r} needs its trained criteria: choice keys in option order, one score level '
                        f'per option, noul only "true"/"false"')
    outputs = 1 if kind == 'noul' else len(options)
    if (not isinstance(head, dict) or head.get('init') not in INITS or not _positive(head.get('temperature'))
            or head.get('outputs') != outputs or type(head.get('outputs')) is not int
            or head.get('loss') != LOSSES[kind]):
        problems.append(f'head {name!r} must have an init of {"/".join(INITS)}, a positive temperature, '
                        f'{outputs} outputs and the {LOSSES[kind]} loss')
        return None
    definition = {'type': kind, 'criteria': criteria}
    if question.get('instructions') is not None:
        definition['instructions'] = question['instructions']
    return kind, tuple(options), definition


TENSORS = ('alpha', 'norm.weight', 'norm.bias', 'fc1.weight', 'fc1.bias', 'fc2.weight', 'fc2.bias')


def load_bundle(found, serving, read_tensors):
    """``found`` is the bundle directory, or ``(directory, adapter)`` with the published version's adapter metadata.
    ValueError: a bundle this runtime cannot serve; OSError: the disk."""
    directory, adapter = found if isinstance(found, tuple) else (found, None)
    try:
        return _parse(Path(directory), adapter, serving, read_tensors)
    except (ValueError, OSError):
        raise
    except Exception as exc:
        # A malformed bundle (a config of the wrong JSON type, ...) is unservable, not a transient failure.
        raise ValueError(f'malformed {FORMAT}: {type(exc).__name__}: {exc}') from exc


def _strict_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError(f'duplicate key {key!r} in {CONFIG_FILE}')
        out[key] = value
    return out


def _parse(directory, adapter, serving, read_tensors):
    def constant(value):
        raise ValueError(f'{CONFIG_FILE} holds {value}')

    cfg = json.loads((directory / CONFIG_FILE).read_text(), object_pairs_hook=_strict_object, parse_constant=constant)
    if not isinstance(cfg, dict):
        raise ValueError(f'{CONFIG_FILE} must be a JSON object')
    trained = check_config(cfg, serving)
    _check_published(trained, adapter)
    tensors = read_tensors(directory / HEAD_FILE, MAX_BUNDLE_BYTES)
    expected = {f'{name}.{tensor}' for name in trained for tensor in TENSORS}
    if set(tensors) != expected:
        missing, extra = sorted(expected - set(tensors)), sorted(set(tensors) - expected)
        raise ValueError(f'{HEAD_FILE} tensors differ from the questions: missing {missing[:4]}, extra {extra[:4]}')
    width, size = cfg['head']['hidden'], serving.hidden_size
    eps = float(cfg['head']['layer_norm_eps'])
    heads, nbytes = {}, 0
    for name, (kind, options, definition) in trained.items():
        k = 1 if kind == 'noul' else len(options)
        shapes = {'alpha': (1,), 'norm.weight': (size,), 'norm.bias': (size,), 'fc1.weight': (width, size),
                  'fc1.bias': (width,), 'fc2.weight': (k, width), 'fc2.bias': (k,)}
        t = {}
        for tensor, shape in shapes.items():
            value = np.asarray(tensors[f'{name}.{tensor}'])
            if (value.dtype != np.float32 or value.shape != shape or not np.isfinite(value).all()
                    or (value.size and float(np.abs(value).max()) > MAX_ABS_WEIGHT)):
                raise ValueError(f'{name}.{tensor} must be finite F32 of shape {list(shape)}, |x| <= {MAX_ABS_WEIGHT:g}')
            # An owned, aligned copy: matmuls on a view into the file's bytes are several times slower.
            t[tensor] = np.array(value, dtype=np.float32, order='C', copy=True)
            nbytes += value.nbytes
        heads[name] = Head(kind, options, float(cfg['heads'][name]['temperature']), eps, np.float32(t['alpha'][0]),
                           t['norm.weight'], t['norm.bias'], t['fc1.weight'], t['fc1.bias'], t['fc2.weight'],
                           t['fc2.bias'], definition)
    return Bundle(cfg, heads, nbytes)


def _check_published(trained, adapter):
    """The bundle must be the one the version was published with: same questions, types and options, when the
    published adapter lists them."""
    published = (adapter or {}).get('questions') if isinstance(adapter, dict) else None
    if published is None:
        return
    if not isinstance(published, dict) or set(published) != set(trained) or any(
            not isinstance(published[name], dict) or published[name].get('type') != kind
            or list(published[name].get('options') or []) != list(options)
            for name, (kind, options, _) in trained.items()):
        raise ValueError(f"{CONFIG_FILE} does not match the published version's questions")

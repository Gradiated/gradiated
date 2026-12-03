"""linden-1 native SystemOne serving: Gradiated's decision front end (prompt.py) over a loopback SGLang engine.

The gateway's /v1/systemone contract (product/packages/contracts/src/systemone.ts), which the TypeSafe SDK speaks, is
the interface: kev_http's App validates requests, and every answer leaves with exactly the fields the gateway checks.
Each request renders one prompt per question; the questions share a prefix, which is prefilled once, and then all of
them go to SGLang in one batched /generate call that returns only the option-label log probabilities.

Published decision models (grad's decision_bundle v3, decision.py) run on the same engine: a request whose model is a
version's runtime name, <workspace UUID>/<version UUID>, is rendered the same way, SGLang also returns each prompt's
last hidden state, and the version's heads turn hidden state and label log probabilities into the answers.
"""
from __future__ import annotations

import argparse
import asyncio
import atexit
import json
import logging
import math
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time

import kev_http
from kev_http import App, HttpError, InvalidRequest, respond_error, respond_json, read_token
import prompt

HERE = Path(__file__).resolve().parent
# The bundle ships the shared lora modules under lora/ (/bundle/lora); in the repository they are
# product/inference/lora, two levels up.
for _lora in (HERE / 'lora', HERE.parent.parent / 'lora'):
    if (_lora / 'head_bundles.py').is_file():
        sys.path.insert(0, str(_lora))
        break
import decision  # noqa: E402
from head_bundles import HeadStore, HeadUnavailable, bundle_fetcher, local_fetcher, read_f32_safetensors  # noqa: E402

log = logging.getLogger('linden.service')

MODEL = 'gradiated/linden-1'
# The immutable Hub commit of gradiated/linden-1, its FP8 checkpoint (BF16 is the bf16 branch); SGLang reads the
# precision from its config. verify-build.py refuses to package an unpinned runtime.
REVISION = 'ca21f84254e58d108e49747deefe08ceb3dfe939'
# linden-1's hidden size: decision heads read the final hidden state of this width.
SERVING_HIDDEN_SIZE = 5376
# The longest prompt SGLang accepts. Requests whose rendered prompt is longer are rejected, never truncated.
MAX_TOKENS = 32768
QUANTIZATIONS = {'none': [], 'fp8': ['--quantization', 'fp8']}
SGLANG_STARTUP_SECONDS = 1500
SGLANG_TIMEOUT_SECONDS = 120
ACTIVE_REQUESTS = 8
# A B300 pass of up to about 4,000 prompt tokens costs little more than a small one, so the questions of a request go
# to the engine in one pass, each with its own copy of the shared prefix, when that pass stays within this many tokens
# (2-5 questions about a short state: 48 ms instead of 96). Larger requests prefill the shared prefix in a pass of its
# own and then score the questions against the cached prefix.
ONE_PASS_MAX_TOKENS = 4096
MEDIA_PARTS = {'image', 'image_url', 'video', 'video_url', 'audio', 'audio_url', 'input_audio', 'file'}
# Published decision versions: heads stay in memory up to this many bytes (about 5.5 MB per question), least recently
# used out; extracted bundles stay on disk up to DECISION_DISK_BUNDLES versions. A bundle download has this long.
DECISION_HEAD_BYTES = 2 * 1024 * 1024 * 1024
DECISION_DISK_BUNDLES = 64
DECISION_FETCH_SECONDS = 120
ANSWER_FIELDS = {'noul': {'type', 'noul'}, 'choice': {'type', 'choice', 'confidence', 'probabilities'},
                 'score': {'type', 'score', 'legend', 'confidence', 'probabilities'}}


def text_only(state):
    """Chat states keep their turns, but only with text content; no media part (a `type` naming media, with its
    payload under that key, as in OpenAI content parts) may appear anywhere. Other objects are data, flattened to text."""
    messages = prompt.chat_messages(state)
    if messages is not None:
        for message in messages:
            content = message.get('content')
            if isinstance(content, list) and any(
                    not isinstance(part, dict) or part.get('type') != 'text' or not isinstance(part.get('text'), str)
                    for part in content):
                raise InvalidRequest('only text content parts are supported')
    stack = [state]
    while stack:
        value = stack.pop()
        if isinstance(value, dict):
            kind = value.get('type')
            if isinstance(kind, str) and kind in MEDIA_PARTS and kind in value:
                raise InvalidRequest('images, audio and files are not supported')
            stack.extend(value.values())
        elif isinstance(value, list):
            stack.extend(value)


def probability(value):
    return type(value) in (int, float) and math.isfinite(value) and 0 <= value <= 1


def outcome_keys(question):
    return (list(question['criteria']) if question['type'] == 'choice'
            else [str(i) for i in range(len(question['criteria']))])


def valid_answer(answer, question):
    """Exactly the answer the gateway accepts (product/services/gateway/src/runtime/systemone.rs)."""
    kind = question['type']
    if not isinstance(answer, dict) or answer.get('type') != kind or set(answer) != ANSWER_FIELDS[kind]:
        return False
    if kind == 'noul':
        return probability(answer['noul'])
    keys = outcome_keys(question)
    probabilities = answer['probabilities']
    if (not probability(answer['confidence']) or not isinstance(probabilities, dict) or set(probabilities) != set(keys)
            or not all(probability(value) for value in probabilities.values())
            or abs(math.fsum(probabilities.values()) - 1) > 0.0001):
        return False
    if kind == 'choice':
        return answer['choice'] in keys
    legend = answer['legend']
    score = answer['score']
    return (isinstance(legend, dict) and set(legend) == set(keys) and all(isinstance(v, str) for v in legend.values())
            and type(score) in (int, float) and math.isfinite(score) and 0 <= score <= len(keys) - 1)


class SGLang:
    """The loopback engine: one prefill per prompt and the log probabilities of chosen next tokens."""

    def __init__(self, url, session, http_error):
        self.url, self.session, self.http_error = url, session, http_error

    def _generate(self, body):
        response = self.session.post(f'{self.url}/generate', json=body, timeout=SGLANG_TIMEOUT_SECONDS)
        response.raise_for_status()
        return response.json()

    def prefill(self, text):
        """Prefill a shared prefix into the radix cache; -> its token count."""
        meta = self._generate({'text': text, 'sampling_params': {'max_new_tokens': 1, 'temperature': 0.0}})['meta_info']
        return int(meta['prompt_tokens'])

    def score(self, texts, label_ids, hidden=False):
        """-> [(label log probabilities in label order, prompt tokens)] for a batch of prompts; with ``hidden``,
        [(..., the last prompt token's final hidden state)]."""
        body = {'text': texts, 'sampling_params': {'max_new_tokens': 1, 'temperature': 0.0},
                'return_logprob': True, 'logprob_start_len': -1, 'token_ids_logprob': label_ids}
        if hidden:
            # One vector per prompt: the last prefill position, which the server's --return-hidden-states-mode last
            # captures without keeping any other position. With one output token there is no decode step to replace it.
            body['return_hidden_states'] = 'last'
        results = self._generate(body)
        if len(texts) == 1 and isinstance(results, dict):
            results = [results]
        if not isinstance(results, list) or len(results) != len(texts):
            raise RuntimeError('SGLang returned a different number of results')
        out = []
        for ids, result in zip(label_ids, results):
            meta = result['meta_info']
            got = {int(row[1]): row[0] for row in (meta.get('output_token_ids_logprobs') or [[]])[0]}
            row = [got.get(i) for i in ids]
            row = [v if v is not None and math.isfinite(v) else -math.inf for v in row]
            if hidden:
                out.append((row, int(meta['prompt_tokens']), last_hidden_state(meta.get('hidden_states'))))
            else:
                out.append((row, int(meta['prompt_tokens'])))
        return out


def last_hidden_state(value):
    """SGLang's hidden state for return_hidden_states "last": one vector, or a list of per-position vectors whose last
    one is the prompt's last token (versions differ). -> float32 [hidden]."""
    import numpy as np

    if value is None:
        raise RuntimeError('SGLang returned no hidden state')
    array = np.asarray(value, dtype=np.float32)
    while array.ndim > 1 and array.shape[0]:
        array = array[-1]
    if array.ndim != 1 or not array.size or not np.isfinite(array).all():
        raise RuntimeError('SGLang returned an invalid hidden state')
    return array


def accepts_model(model):
    return model == MODEL or (isinstance(model, str) and decision.RUNTIME_NAME.match(model) is not None)


class Engine:
    model = MODEL

    def __init__(self, renderer, sglang, sglang_alive, heads=None):
        self.renderer, self.sglang, self.sglang_alive = renderer, sglang, sglang_alive
        # A HeadStore of published decision versions, or None when this runtime serves linden-1 only.
        self.heads = heads
        self.healthy = True
        self.decision_requests = 0

    def needs_load(self, model):
        """Whether a request for ``model`` would first have to load a decision version."""
        match = decision.RUNTIME_NAME.match(model) if isinstance(model, str) and model != MODEL else None
        return match is not None and self.heads is not None and not self.heads.loaded(*match.groups())

    def bundle(self, model):
        """The published decision version a runtime name names (HeadUnavailable: 503 for that version)."""
        match = decision.RUNTIME_NAME.match(model) if isinstance(model, str) else None
        if match is None:
            raise InvalidRequest(f'model must be {MODEL} or a published decision version')
        if self.heads is None:
            raise HeadUnavailable('this runtime does not serve published decision versions')
        # No request waits on another request's load of the same version (it would hold a worker thread, and a
        # request slot, for up to the gate wait): it gets 503 with Retry-After instead.
        return self.heads.get(match.group(1), match.group(2), wait=False)

    def probe(self, workspace_id, version_id):
        """Qualification: load the version's heads and answer a canary with every trained question."""
        model = f'{workspace_id}/{version_id}'
        bundle = self.bundle(model)
        questions = bundle.probe_questions()
        out = self.answer({'model': model, 'state': 'Qualification request: the parcel arrived two days late.',
                           'questions': questions})
        if set(out['answers']) != set(questions):
            raise RuntimeError('decision probe did not answer every question')

    def answer(self, data):
        if not self.healthy or not self.sglang_alive():
            self.healthy = False
            raise RuntimeError('runtime requires restart')
        state, questions = data['state'], data['questions']
        text_only(state)
        model = data.get('model', MODEL)
        bundle = None
        if model != MODEL:
            bundle = self.bundle(model)
            try:
                # Trained names, types and option sets; choice criteria in trained option order.
                bound = bundle.bind(questions)
            except ValueError as exc:
                raise InvalidRequest(str(exc)) from None
            self.decision_requests += 1
        else:
            bound = questions
        answers = {key: prompt.certain(q) for key, q in bound.items() if prompt.single_outcome(q)}
        asked = {key: q for key, q in bound.items() if key not in answers}
        certain = {key: q for key, q in bound.items() if key in answers}
        try:
            # Rendering problems (too many options for the label set, unrenderable JSON) are the client's. A decision
            # version renders every trained question (bundle order) and forwards only the requested ones.
            rendered = (self.renderer.render(state, bundle.render_set(asked) if bundle else asked)
                        if asked else None)
            certain_tokens = self._question_tokens(certain)
        except (ValueError, KeyError, TypeError) as exc:
            raise InvalidRequest(f'invalid decision request: {exc}') from None
        outputs = None
        try:
            # Only the engine runs here: any failure in this block is the engine's, and needs a restart.
            if not asked:
                input_tokens = self._count(state)
            elif bundle is None:
                input_tokens = self._score(rendered, asked, answers)
            else:
                input_tokens, outputs = self._forward(rendered, asked, bundle.hidden_size)
        except self.sglang.http_error as exc:
            # SGLang answers 400 for a prompt over the context length; anything else is a failed engine.
            if exc.response is not None and exc.response.status_code == 400:
                raise InvalidRequest(f'request exceeds {MAX_TOKENS} tokens') from None
            self.healthy = False
            raise RuntimeError('inference failed; runtime requires restart') from None
        except Exception:
            self.healthy = False
            raise RuntimeError('inference failed; runtime requires restart') from None
        if certain and self._count(state) + max(map(self.renderer.count, map(prompt.certain_text, certain.values()))) \
                > MAX_TOKENS:
            # SGLang enforces the limit only for prompts it sees; a question answered without the model gets the same
            # limit on the state-plus-question prompt it would have had.
            raise InvalidRequest(f'request exceeds {MAX_TOKENS} tokens')
        if outputs is not None:
            self._apply_heads(model, bundle, asked, outputs, answers)
        # Questions answered without the model still count: their rendered text is input like any other.
        input_tokens += certain_tokens
        answers = {key: answers[key] for key in questions}
        if bundle is None and any(not valid_answer(answers[key], question) for key, question in questions.items()):
            self.healthy = False
            raise RuntimeError('invalid decision model output')
        return {'model': model, 'answers': answers,
                'usage': {'input_tokens': input_tokens, 'cached_input_tokens': 0, 'output_tokens': 0}}

    def _apply_heads(self, model, bundle, asked, outputs, answers):
        """The version's heads over the engine's outputs. Any failure here (non-finite logits, an answer the gateway
        would refuse) belongs to the version: it answers 503 (qualification 422) and is negative-cached, and the
        runtime stays healthy."""
        try:
            for (key, question), (row, hidden) in zip(asked.items(), outputs):
                answer = bundle.heads[key].answer(question, hidden, row)
                if not valid_answer(answer, question):
                    raise decision.HeadError('decision head produced an invalid answer')
                answers[key] = answer
        except Exception as exc:
            log.error('decision_head_failed model=%s error=%s: %s', model, type(exc).__name__, exc)
            workspace_id, version_id = decision.RUNTIME_NAME.match(model).groups()
            self.heads.invalidate(workspace_id, version_id)
            raise HeadUnavailable('this decision version produced an invalid answer', invalid=True) from None

    def _forward(self, rendered, asked, width):
        """Engine outputs for a decision version: -> (input tokens, [(label log probabilities, last hidden state)]).
        Missing or malformed outputs are engine faults."""
        keys = [rendered.prompts[key][1] for key in asked]
        results, input_tokens = self._run(rendered, asked, keys, hidden=True)
        outputs = []
        for (row, _, hidden) in results:
            if not all(math.isfinite(v) for v in row) or hidden.shape != (width,):
                raise RuntimeError('SGLang returned no label log probabilities or hidden state of the model width')
            outputs.append((row, hidden))
        return input_tokens, outputs

    def _score(self, rendered, asked, answers):
        keys = [rendered.prompts[key][1] for key in asked]
        results, input_tokens = self._run(rendered, asked, keys)
        for (key, question), question_keys, (row, _) in zip(asked.items(), keys, results):
            answers[key] = prompt.answer(question, question_keys, row)
        return input_tokens

    def _run(self, rendered, asked, keys, hidden=False):
        """One batched engine call for the asked questions' prompts (the shared prefix prefilled first when the
        one-pass batch would be large). -> (results, distinct input tokens)."""
        label_ids = [self.renderer.label_ids[:len(k)] for k in keys]
        prefix_tokens = self.renderer.count(rendered.prefix) if len(asked) > 1 else 0
        if prefix_tokens:
            one_pass = prefix_tokens * len(asked) + sum(
                self.renderer.count(rendered.prompts[key][0][len(rendered.prefix):]) for key in asked)
            if one_pass > ONE_PASS_MAX_TOKENS:
                self.sglang.prefill(rendered.prefix)
        texts = [rendered.prompts[key][0] for key in asked]
        results = (self.sglang.score(texts, label_ids, hidden=True) if hidden
                   else self.sglang.score(texts, label_ids))
        if len(results) != len(texts):
            raise RuntimeError('SGLang returned a different number of results')
        # Usage counts the distinct tokens of the request: the shared prefix once, then each question's own part.
        if not prefix_tokens:
            return results, sum(result[1] for result in results)
        return results, prefix_tokens + sum(max(0, result[1] - prefix_tokens) for result in results)

    def _question_tokens(self, questions):
        """Tokens of the question blocks of questions answered without the model."""
        return sum(self.renderer.count(prompt.certain_text(q)) for q in questions.values())

    def _count(self, state):
        """Input tokens of a request answered without the model (only single-outcome questions): its state."""
        prefix, _, _ = prompt.frame(self.renderer.tokenizer, state, None, False)
        return max(1, self.renderer.count(prefix))


class Slots:
    """A bounded admission counter with the Lock interface kev_http's App uses."""

    def __init__(self, count):
        self.count, self.used, self.lock = count, 0, threading.Lock()

    def acquire(self, blocking=True):
        with self.lock:
            if self.used >= self.count:
                return False
            self.used += 1
            return True

    def release(self):
        with self.lock:
            if self.used <= 0:
                raise RuntimeError('release without acquire')
            self.used -= 1

    def locked(self):
        with self.lock:
            return self.used >= self.count


class Busy(Exception):
    """Every request slot is taken (429)."""


async def respond_unavailable(send, message, retry_after=None):
    body = json.dumps({'error': {'message': message}}).encode()
    headers = [(b'content-type', b'application/json'), (b'content-length', str(len(body)).encode())]
    if retry_after:
        headers.append((b'retry-after', str(int(retry_after)).encode()))
    await send({'type': 'http.response.start', 'status': 503, 'headers': headers})
    await send({'type': 'http.response.body', 'body': body})


class RuntimeApp(App):
    def __init__(self, engine, token=None, active_requests=ACTIVE_REQUESTS):
        super().__init__(engine, token)
        # SGLang batches concurrent prefills; the host proxy admits up to the pinned active_requests.
        self.slot = Slots(active_requests)

    async def __call__(self, scope, receive, send):
        if scope['type'] == 'http' and scope['path'] == '/health' and not (
                self.engine.healthy and self.engine.sglang_alive()):
            return await respond_error(send, 503, 'runtime requires restart')
        if scope['type'] == 'http' and scope['path'] == '/internal/adapters/probe':
            return await self._probe(scope, receive, send)
        return await super().__call__(scope, receive, send)

    async def _probe(self, scope, receive, send):
        """The adapter loader's qualification contract, as the router runtime answers it:
        {name: <version UUID>, workspace_id} -> {ready: true}; 422 invalid_adapter for a bundle this runtime cannot
        serve, 503 adapter_unavailable when it cannot be fetched, 503 preparation_failed when the canary fails."""
        headers = scope.get('headers', [])
        if not self._authorized(headers):
            return await respond_error(send, 401, 'unauthorized')
        if scope['method'] != 'POST':
            return await respond_error(send, 405, 'method not allowed')
        try:
            body = await self._read_body(headers, receive)
        except HttpError as exc:
            return await respond_error(send, exc.status, exc.message)
        if body is None:
            return
        ids = (body.get('workspace_id'), body.get('name')) if isinstance(body, dict) else (None, None)
        if not all(isinstance(v, str) and decision.UUID_RE.match(v) for v in ids):
            return await respond_json(send, 422, {'error': 'invalid_adapter'})
        try:
            # The load runs outside the request slots (it is bounded by the head store's load slots); the canary
            # then takes a request slot like any request.
            await asyncio.to_thread(self.engine.bundle, f'{ids[0]}/{ids[1]}')
            if not self.slot.acquire(blocking=False):
                self.busy_rejections += 1
                return await respond_error(send, 429, 'runtime busy')
            try:
                await asyncio.to_thread(self.engine.probe, *ids)
            finally:
                self.slot.release()
        except HeadUnavailable as exc:
            error = ('invalid_adapter' if exc.invalid else 'capacity_unavailable' if exc.retry_after
                     else 'adapter_unavailable')
            return await respond_json(send, 422 if exc.invalid else 503, {'error': error})
        except InvalidRequest:
            return await respond_json(send, 422, {'error': 'invalid_adapter'})
        except Exception as exc:
            log.error('decision_probe_failed error=%s', type(exc).__name__)
            return await respond_json(send, 503, {'error': 'preparation_failed'})
        return await respond_json(send, 200, {'ready': True})

    async def _read_body(self, headers, receive):
        """kev_http's bounded JSON body read (-> None if the client left)."""
        header_map = dict(headers)
        if header_map.get(b'content-type', b'').split(b';', 1)[0].strip() != b'application/json':
            raise HttpError(415, 'application/json required')
        length = header_map.get(b'content-length', b'0')
        if not length.isdigit():
            raise HttpError(400, 'invalid content-length')
        if int(length) > kev_http.MAX_BODY:
            raise HttpError(413, kev_http.BODY_TOO_LARGE)
        body = bytearray()
        try:
            async with asyncio.timeout(kev_http.BODY_READ_TIMEOUT_SECONDS):
                while True:
                    event = await receive()
                    if event['type'] == 'http.disconnect':
                        return None
                    chunk = event.get('body', b'')
                    if len(body) + len(chunk) > kev_http.MAX_BODY:
                        raise HttpError(413, kev_http.BODY_TOO_LARGE)
                    body.extend(chunk)
                    if not event.get('more_body', False):
                        break
        except TimeoutError:
            raise HttpError(408, 'body read timeout') from None
        try:
            return json.loads(body, object_pairs_hook=kev_http._object)
        except (ValueError, RecursionError, InvalidRequest):
            raise HttpError(422, 'invalid request') from None

    async def _read_json_body(self, headers, receive):
        """kev_http's validation, with linden-1 or a published decision version as the model."""
        data = await self._read_body(headers, receive)
        if data is None:
            return None
        model = data.get('model') if isinstance(data, dict) else None
        try:
            if not accepts_model(model):
                raise InvalidRequest('unknown model')
            return kev_http.validate(data, model)
        except (ValueError, RecursionError, InvalidRequest):
            raise HttpError(422, 'invalid request') from None

    async def _infer(self, send, data):
        # kev_http's, with a version whose heads cannot be loaded answering 503 for that version only.
        task = asyncio.create_task(asyncio.to_thread(self.work, data))
        self.tasks.add(task)
        task.add_done_callback(self.finished)
        try:
            result = await asyncio.shield(task)
        except InvalidRequest as exc:
            return await respond_error(send, 422, str(exc))
        except Busy:
            return await respond_error(send, 429, 'runtime busy')
        except HeadUnavailable as exc:
            return await respond_unavailable(send, str(exc), exc.retry_after)
        except Exception:
            return await respond_error(send, 500, 'inference failed')
        await respond_json(send, 200, result)

    def work(self, data):
        held = True
        try:
            if self.engine.needs_load(data.get('model')):
                # A cold load (download and parse, up to DECISION_FETCH_SECONDS) does not hold one of the request
                # slots warm traffic and linden-1 need: it gives its slot back, loads under the head store's own load
                # slots (busy: 503 with Retry-After), then takes a slot again for the forward pass. Only the request
                # that starts a load waits for it; one for a version another request is loading gets 503 with
                # Retry-After at once instead of holding a worker thread.
                self.slot.release()
                held = False
                self.engine.bundle(data['model'])
                if not self.slot.acquire(blocking=False):
                    self.busy_rejections += 1
                    raise Busy()
                held = True
            return self.engine.answer(data)
        except (InvalidRequest, HeadUnavailable, Busy):
            raise
        except Exception as exc:
            log.error('inference_failed error=%s', type(exc).__name__)
            raise
        finally:
            if held:
                self.slot.release()

    def _metrics(self):
        heads = self.engine.heads
        lines = [super()._metrics(),
                 '# TYPE linden_decision_requests_total counter\n',
                 f'linden_decision_requests_total {self.engine.decision_requests}\n']
        if heads is not None:
            lines += ['# TYPE linden_decision_versions gauge\n', f'linden_decision_versions {len(heads.heads)}\n',
                      '# TYPE linden_decision_head_bytes gauge\n', f'linden_decision_head_bytes {heads.bytes}\n',
                      '# TYPE linden_decision_head_loads_total counter\n',
                      f'linden_decision_head_loads_total {heads.loads}\n',
                      '# TYPE linden_decision_head_load_failures_total counter\n',
                      f'linden_decision_head_load_failures_total {heads.failures}\n',
                      '# TYPE linden_decision_head_evictions_total counter\n',
                      f'linden_decision_head_evictions_total {heads.evictions}\n']
        return ''.join(lines)


def die_with_parent():
    """Linux PR_SET_PDEATHSIG: the engine never outlives the adapter and keeps the GPU."""
    import ctypes
    import signal

    if ctypes.CDLL('libc.so.6', use_errno=True).prctl(1, signal.SIGKILL) != 0:
        os._exit(1)


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def sglang_command(checkpoint, port, quantization):
    if quantization not in QUANTIZATIONS:
        raise RuntimeError(f'LINDEN_QUANTIZATION must be one of {sorted(QUANTIZATIONS)}')
    return [sys.executable, '-m', 'sglang.launch_server', '--model-path', checkpoint, '--served-model-name', 'm',
            '--tp', '1', '--host', '127.0.0.1', '--port', str(port), '--mem-fraction-static', '0.85',
            # One token beyond the prompt limit: each request also asks for the scored label token.
            '--context-length', str(MAX_TOKENS + 1), '--chunked-prefill-size', str(MAX_TOKENS),
            '--enable-fp32-lm-head',
            # Published decision versions read each prompt's last hidden state. "last" lets a request ask for that one
            # vector; --enable-return-hidden-states would capture every prefill position of every request.
            '--return-hidden-states-mode', 'last', *QUANTIZATIONS[quantization]]


def start_sglang(checkpoint, quantization):
    import requests

    port = free_port()
    # The checkpoint is local; the engine must not reach the Hub or run checkpoint code.
    environment = {**os.environ, 'HF_HUB_OFFLINE': '1', 'TRANSFORMERS_OFFLINE': '1'}
    process = subprocess.Popen(sglang_command(checkpoint, port, quantization), env=environment,
                               stdin=subprocess.DEVNULL, preexec_fn=die_with_parent)
    atexit.register(process.kill)
    deadline = time.monotonic() + SGLANG_STARTUP_SECONDS
    url = f'http://127.0.0.1:{port}'
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError('SGLang exited during startup')
        try:
            if requests.get(f'{url}/health', timeout=3).status_code == 200:
                return process, url
        except requests.RequestException:
            pass
        time.sleep(2)
    process.kill()
    raise RuntimeError('SGLang did not become healthy')


def snapshot(cache):
    from huggingface_hub import snapshot_download

    if len(REVISION) != 40:
        raise RuntimeError('linden-1 revision is not pinned')
    # Weights, tokenizer and configuration only: no code from the model repository runs.
    return snapshot_download(MODEL, revision=REVISION, cache_dir=cache,
                             allow_patterns=['*.json', '*.safetensors', '*.jinja'])


def hidden_size(checkpoint):
    config = json.loads((Path(checkpoint) / 'config.json').read_text())
    return int((config.get('text_config') or config)['hidden_size'])


def decision_heads(fetch):
    """The HeadStore of published decision versions on this checkpoint."""
    serving = decision.Serving(MODEL, REVISION, SERVING_HIDDEN_SIZE, MAX_TOKENS)
    return HeadStore(fetch, lambda found: decision.load_bundle(found, serving, read_f32_safetensors),
                     DECISION_HEAD_BYTES, noun='decision version')


def load(checkpoint, quantization, fetch=None):
    import requests
    from transformers import AutoTokenizer

    if hidden_size(checkpoint) != SERVING_HIDDEN_SIZE:
        raise RuntimeError(f'the checkpoint is not {SERVING_HIDDEN_SIZE} wide')
    process, url = start_sglang(checkpoint, quantization)
    renderer = prompt.Renderer(AutoTokenizer.from_pretrained(checkpoint))
    session = requests.Session()
    session.mount('http://', requests.adapters.HTTPAdapter(pool_connections=4, pool_maxsize=ACTIVE_REQUESTS * 2))
    sglang = SGLang(url, session, requests.HTTPError)
    return Engine(renderer, sglang, lambda: process.poll() is None, decision_heads(fetch) if fetch else None)


def warm(engine):
    started = time.perf_counter()
    questions = {
        'delayed': {'type': 'noul', 'instructions': 'Is the shipment delayed?'},
        'route': {'type': 'choice', 'instructions': 'Choose a desk.',
                  'criteria': {'shipping': 'Shipping delays', 'billing': 'Payments'}},
        'urgency': {'type': 'score', 'instructions': 'Rate urgency.', 'criteria': ['routine', 'urgent']}}
    # Short (read twice), one question, and long (read once with the question header) requests.
    for state, asked in (('The shipment is delayed.', questions),
                         ('The shipment is delayed.', {'delayed': questions['delayed']}),
                         ({'ticket': 'The shipment is delayed. ' * 700}, questions)):
        engine.answer({'model': MODEL, 'state': state, 'questions': asked})
    # Decision versions need the last hidden state: the engine must return one vector of the model's width.
    rendered = engine.renderer.render('The shipment is delayed.', {'delayed': questions['delayed']})
    text, keys = rendered.prompts['delayed']
    (row, _, hidden), = engine.sglang.score([text], [engine.renderer.label_ids[:len(keys)]], hidden=True)
    if hidden.shape != (SERVING_HIDDEN_SIZE,) or not all(math.isfinite(v) for v in row):
        raise RuntimeError(f'SGLang returned a hidden state of shape {hidden.shape}, not ({SERVING_HIDDEN_SIZE},)')
    log.info('Runtime warmup completed in %.3fs', time.perf_counter() - started)


def decision_fetcher(args):
    """Published decision versions come through the adapter grant path when the host gives the runtime the API and
    download hosts; --local-bundles reads <dir>/<version UUID>/ instead (development). Neither: linden-1 only."""
    if args.local_bundles:
        return local_fetcher(args.local_bundles)
    api = os.environ.get('GRADIATED_API_BASE_URL')
    if not api:
        log.info('GRADIATED_API_BASE_URL is not set: published decision versions answer 503')
        return None
    hosts = frozenset(h for h in os.environ.get('LORA_DOWNLOAD_HOSTS', '').split(',') if h)
    # The host agent makes only the allocation's lora/ directory writable by the runtime user.
    root = args.bundle_dir or Path(os.environ.get('GRADIATED_RUNTIME_DIR', '.')) / 'lora' / 'decision-heads'
    return bundle_fetcher(api, root, hosts, adapter_format=decision.FORMAT, payload=decision.PAYLOAD,
                          max_bytes=decision.MAX_BUNDLE_BYTES, deadline_seconds=DECISION_FETCH_SECONDS,
                          keep=DECISION_DISK_BUNDLES)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--token-file', type=Path)
    parser.add_argument('--checkpoint', type=Path,
                        help=f'Development: a local snapshot of {MODEL} at {REVISION} instead of the Hub download')
    parser.add_argument('--bundle-dir', type=Path, help='Where fetched decision bundles are kept')
    parser.add_argument('--local-bundles', type=Path,
                        help='Development: read decision versions from <dir>/<version UUID>/ instead of grants')
    args = parser.parse_args()
    logging.basicConfig(stream=sys.stderr, level=logging.INFO, format='%(levelname)s %(name)s %(message)s')
    token = read_token(args.token_file) if args.token_file is not None else None
    checkpoint = args.checkpoint or snapshot(os.environ.get('HF_HOME', str(Path.home() / '.cache/huggingface')))
    engine = load(checkpoint, os.environ.get('LINDEN_QUANTIZATION', 'none'), decision_fetcher(args))
    warm(engine)
    import uvicorn
    uvicorn.run(RuntimeApp(engine, token), host='127.0.0.1', port=args.port,
                workers=1, limit_concurrency=64, timeout_keep_alive=5, access_log=False, log_level='warning')


if __name__ == '__main__':
    main()

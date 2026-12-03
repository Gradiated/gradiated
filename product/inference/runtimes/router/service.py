"""Router heads on one frozen backbone, served as native SystemOne (docs/ROUTER_SERVING.md).

One process per GPU holds the backbone the router recipe is locked to: Qwen3.5-2B cut after
decoder layer L (``backbone.json``), read at the last token's residual stream. Each published
router version adds only its MLP head (``router_head.safetensors``, about 2 MB) and
``router_config.json``, loaded on first use and kept in an LRU bounded by bytes. Requests from
every router and tenant are micro-batched through one backbone forward pass, then each request
gets its own head (``Batcher``). Prompts are rendered by grad's own renderer and the policy is
grad's ``RouterPolicy``, both vendored at one pinned grad commit (``source.json``).
"""
from __future__ import annotations

import argparse
import asyncio
import collections
import concurrent.futures
import contextlib
import dataclasses
import functools
import hashlib
import hmac
import json
import logging
import math
import os
from pathlib import Path
import re
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parent / "vendor"))

from grad_router import RouterPolicy  # noqa: E402
from grad_trainer.errors import RecipeConfigError, RecipeDataError  # noqa: E402
from grad_trainer.templates import TEMPLATE_REVISIONS, render_chat, tokenize_rendered  # noqa: E402

from kev_http import HttpError, _object, read_token, respond_error, respond_json, respond_text  # noqa: E402

log = logging.getLogger("router")

SERVED_MODEL = "gradiated/router-heads"
MAX_TOKENS = 32768  # The recipe's own cap: a router left-truncates to its max_seq_len, at most this.
MAX_BODY = 8 * 1024 * 1024
BODY_READ_TIMEOUT_SECONDS = 15
# Admission: requests in flight in this process (rendering, queued or on the GPU). More are 429.
MAX_ACTIVE = 256
# The micro-batcher's bounds: queued requests in all and per tenant (workspace), the padded
# tokens and requests in one forward pass, and how long a request may wait for the GPU.
MAX_QUEUED = 192
MAX_QUEUED_PER_TENANT = 48
MAX_BATCH = 64
# Padded tokens per batch; a lone prompt longer than this still runs, alone. On an H100 the
# cut Qwen3.5-2B saturates at about 180k tokens/s from about 4k tokens per pass, so larger
# batches add latency (and a light tenant's wait for the pass ahead of it) without throughput.
MAX_BATCH_TOKENS = 8192
QUEUE_TIMEOUT_SECONDS = 2.0
PAD_MULTIPLE = 64  # padded widths are multiples of this, bounding the shapes the kernels see
LONG_WIDTH = 4096  # ... and above it, of LONG_MULTIPLE
LONG_MULTIPLE = 1024
# A short pass is bound by kernel launches, not compute (an H100 takes about 22 ms for one
# prompt of up to 1k tokens): up to this many padded tokens, a pass is filled up to a power
# of two with copies of a row rather than cut into several passes.
FILL_ROWS_TOKENS = 4096
RENDER_THREADS = 8
RENDERS_PER_TENANT = 2  # a tenant renders at most this many requests at once, so others get threads
MAX_DEPTH = 32
MAX_OPTIONS = 255
MAX_CANDIDATES = 64  # MAX_ROUTER_CANDIDATES in the contracts: publish refuses more.
# The MLP head: LayerNorm(hidden) -> Linear(hidden, head.hidden) -> GELU -> Linear(head.hidden, C).
# On Qwen3.5-2B (2,048 wide) with 256 hidden units it is about 0.53M parameters, 2.1 MB in F32.
HEAD_SPEC = {"type": "mlp", "activation": "gelu", "norm": "layernorm"}
MAX_HEAD_HIDDEN = 1024
MAX_HEAD_BYTES = 12 * 1024 * 1024  # within the 16 MiB a router bundle may unpack to
MAX_NAME = 200
# Heads stay on the GPU, least recently used out: about 1,900 routers of 2.1 MB in 4 GiB. An
# evicted head reloads from the verified bundle on disk (MAX_DISK_BUNDLES) in milliseconds.
HEAD_CACHE_BYTES = 4 * 1024 * 1024 * 1024
FAILED_LOAD_TTL_SECONDS = 30  # A version that failed to load answers 503 at once for this long.
GATE_WAIT_SECONDS = 5  # Concurrent requests wait this long for another request's head load.
BUNDLE_FETCH_SECONDS = 10
HEAD_FILES = ("router_config.json", "router_head.safetensors")
PRIORITIES = (-10, 0, 10)
UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
RUNTIME_NAME = re.compile(rf"^({UUID})/({UUID})$")


class InvalidRequest(Exception):
    pass


class Busy(Exception):
    """The runtime or this tenant's queue is full (429), or a request waited too long (503)."""

    def __init__(self, message, status=429):
        super().__init__(message)
        self.status = status


class HeadUnavailable(Exception):
    """The version's head could not be fetched or does not fit this runtime (503 for that version)."""

    def __init__(self, message, invalid=False):
        super().__init__(message)
        self.invalid = invalid  # The bundle itself is unservable here, not just unreachable.


@dataclasses.dataclass(frozen=True)
class BackboneSpec:
    repository: str
    revision: str
    hidden_size: int
    layer: int | None = None  # decoder layers run; the feature is the residual after the last one


# --------------------------------------------------------------------------- heads


def check_config(cfg, backbone):
    """The bundle must be a frozen-head router trained on exactly this backbone."""
    problems = []
    if cfg.get("format") != "router_bundle" or cfg.get("format_version") not in (1, 2):
        problems.append("not a router_bundle config of format version 1 or 2")
    if (cfg.get("adapter") or {}).get("kind") != "frozen_head":
        problems.append("adapter kind is not frozen_head")
    if cfg.get("base_model_repo") != backbone.repository or cfg.get("base_model_revision") != backbone.revision:
        problems.append(f"trained on {cfg.get('base_model_repo')}@{cfg.get('base_model_revision')}, "
                        f"not {backbone.repository}@{backbone.revision}")
    if cfg.get("pooling") != "last_token" or cfg.get("truncation_side") != "left":
        problems.append("pooling or truncation differs from last_token/left")
    # A bundle without `layer` read the full-depth model after its final norm: another feature.
    if cfg.get("layer") != backbone.layer:
        problems.append(f"trained on the residual after layer {cfg.get('layer')}, not {backbone.layer}")
    if cfg.get("hidden_size") != backbone.hidden_size:
        problems.append(f"hidden_size {cfg.get('hidden_size')} is not {backbone.hidden_size}")
    length = cfg.get("max_seq_len")
    if type(length) is not int or not 0 < length <= MAX_TOKENS:
        problems.append(f"max_seq_len must be 1..{MAX_TOKENS}")
    if cfg.get("template_revision") not in TEMPLATE_REVISIONS:
        problems.append(f"template {cfg.get('template_revision')!r} has no renderer here")
    kwargs = cfg.get("chat_template_kwargs") or {}
    if kwargs.get("add_generation_prompt") is not True or kwargs.get("enable_thinking", True) is not True:
        problems.append("chat_template_kwargs differ from the recipe's")
    if cfg.get("head_file") != "router_head.safetensors":
        problems.append("head_file is not router_head.safetensors")
    head = cfg.get("head")
    if (not isinstance(head, dict) or set(head) != {*HEAD_SPEC, "hidden"}
            or any(head.get(k) != v for k, v in HEAD_SPEC.items())
            or type(head.get("hidden")) is not int or not 0 < head["hidden"] <= MAX_HEAD_HIDDEN):
        problems.append(f"head must be {{type: mlp, hidden: 1..{MAX_HEAD_HIDDEN}, activation: gelu, norm: layernorm}}, "
                        f"not {head!r}")
    candidates = cfg.get("candidates")
    if (not isinstance(candidates, list) or not 2 <= len(candidates) <= MAX_CANDIDATES
            or len(set(candidates)) != len(candidates)
            or not all(isinstance(c, str) and 0 < len(c) <= MAX_NAME for c in candidates)):
        problems.append(f"candidates must be 2 to {MAX_CANDIDATES} distinct names")
    elif not problems and head_bytes(cfg["hidden_size"], head["hidden"], len(candidates)) > MAX_HEAD_BYTES:
        problems.append(f"the head exceeds {MAX_HEAD_BYTES // 2**20} MiB")
    if problems:
        raise ValueError("; ".join(problems))


def check_published(cfg, adapter):
    """The bundle must be the one the version was published with: same candidates and fallback."""
    if adapter is not None and (list(cfg.get("candidates") or []) != list(adapter.get("candidates") or [])
                                or cfg.get("fallback_model") != adapter.get("fallback_model")):
        raise ValueError("router_config.json does not match the published version's candidates and fallback")


def head_bytes(hidden, units, candidates):
    return 4 * (2 * hidden + units * hidden + units + candidates * units + candidates)


@dataclasses.dataclass(frozen=True)
class Head:
    """A router version's MLP head, on the backbone's device in F32 and in eval mode (dropout
    is training-only): logits = fc2(gelu(fc1(layer_norm(x)))), with torch's defaults (LayerNorm
    eps 1e-5, exact erf GELU), as grad's recipe trains it."""

    config: dict
    policy: RouterPolicy
    module: object  # torch.nn.Sequential(LayerNorm, Linear, GELU, Linear), eval, no grad
    nbytes: int = 0

    @property
    def candidates(self):
        return self.policy.candidates

    def apply(self, features, rows):
        """Logits (float64 lists) for ``rows`` of a batch's float32 features, in one pass."""
        import torch

        with torch.inference_mode():
            index = torch.tensor(rows, device=features.device)
            return self.module(features.index_select(0, index)).double().cpu().tolist()


def load_head(found, backbone, device="cpu"):
    """``found`` is the bundle directory, or ``(directory, adapter)`` with the published version's
    adapter metadata, whose candidates and fallback the bundle must match."""
    directory, expected = found if isinstance(found, tuple) else (found, None)
    try:
        return _parse_head(Path(directory), backbone, expected, device)
    except (ValueError, OSError):
        raise  # ValueError: an unservable bundle (422); OSError: the disk, not the bundle (503).
    except Exception as exc:
        # A malformed bundle (bad safetensors, a config of the wrong JSON type, ...) is
        # unservable, not a transient failure.
        raise ValueError(f"malformed router bundle: {type(exc).__name__}: {exc}") from exc


def _parse_head(directory, backbone, expected, device):
    cfg = json.loads((directory / "router_config.json").read_text(), object_pairs_hook=_object)
    if not isinstance(cfg, dict):
        raise ValueError("router_config.json must be a JSON object")
    check_config(cfg, backbone)
    check_published(cfg, expected)
    policy = RouterPolicy.from_config(cfg)  # validates the policy fields the way grad does

    import torch
    from safetensors.torch import load_file

    if not set(policy.route_order) <= set(policy.candidates):
        raise ValueError("route_order names a model that is not a candidate")
    tensors = load_file(str(directory / "router_head.safetensors"))
    count, hidden, units = len(cfg["candidates"]), backbone.hidden_size, cfg["head"]["hidden"]
    shapes = {"ln.weight": (hidden,), "ln.bias": (hidden,), "fc1.weight": (units, hidden), "fc1.bias": (units,),
              "fc2.weight": (count, units), "fc2.bias": (count,)}
    if (set(tensors) != set(shapes) or any(t.dtype != torch.float32 or tuple(t.shape) != shapes[n]
                                           or not bool(torch.isfinite(t).all()) for n, t in tensors.items())):
        raise ValueError("router_head.safetensors must hold finite F32 ln, fc1 and fc2 weights and biases "
                         f"of shapes {shapes}")
    module = torch.nn.Sequential(collections.OrderedDict([
        ("ln", torch.nn.LayerNorm(hidden)), ("fc1", torch.nn.Linear(hidden, units)), ("gelu", torch.nn.GELU()),
        ("fc2", torch.nn.Linear(units, count))]))
    module.load_state_dict(tensors, strict=True)
    module = module.to(device).eval().requires_grad_(False)
    return Head(cfg, policy, module, head_bytes(hidden, units, count))


class _Gate:
    """A version's load lock and how many requests hold or wait on it."""

    def __init__(self):
        self.lock = threading.Lock()
        self.refs = 0


class HeadStore:
    """Heads by version, loaded once per (workspace, version) and kept in an LRU bounded by bytes."""

    def __init__(self, fetch, backbone, capacity_bytes=HEAD_CACHE_BYTES, loader=load_head, size=None,
                 failure_ttl=FAILED_LOAD_TTL_SECONDS, gate_wait=GATE_WAIT_SECONDS, clock=time.monotonic):
        self.fetch, self.backbone, self.capacity, self.loader = fetch, backbone, capacity_bytes, loader
        self.failure_ttl, self.gate_wait, self.clock = failure_ttl, gate_wait, clock
        self.failed = {}  # key -> (retry after, invalid): a broken version answers 503 at once.
        self.size = size or (lambda head: getattr(head, "nbytes", 0))
        self.bytes = 0
        self.heads = collections.OrderedDict()
        self.lock = threading.Lock()
        self.loading = {}
        self.loads = self.failures = 0

    def get(self, workspace_id, version_id):
        key = (workspace_id, version_id)
        with self.lock:
            if key in self.heads:
                self.heads.move_to_end(key)
                return self.heads[key]
            self._raise_if_failed(key)
            # A gate lives while any request holds or waits on it, so two requests for one
            # version always share it; the last one out removes it.
            gate = self.loading.setdefault(key, _Gate())
            gate.refs += 1
        try:
            # One load per version; others wait for it, but not longer than gate_wait.
            if not gate.lock.acquire(timeout=self.gate_wait):
                raise HeadUnavailable("this router version is still loading")
        except BaseException:
            self._leave(key, gate)
            raise
        try:
            with self.lock:
                if key in self.heads:
                    return self.heads[key]
                self._raise_if_failed(key)
            try:
                found = self.fetch(workspace_id, version_id)
                try:
                    head = self.loader(found, self.backbone)
                finally:
                    # The bundle directory may be pruned from disk once it is parsed.
                    release = getattr(self.fetch, "release", None)
                    if release is not None:
                        release(found)
            except Exception as exc:
                # The gate stays, and the failure is remembered for failure_ttl: waiters and
                # later requests answer 503 at once instead of fetching again one by one.
                invalid = isinstance(exc, (ValueError, KeyError, TypeError))
                with self.lock:
                    self.failures += 1
                    self.failed[key] = (self.clock() + self.failure_ttl, invalid)
                log.warning("head_load_failed version=%s error=%s: %s", version_id, type(exc).__name__, exc)
                raise HeadUnavailable("this router version could not be loaded", invalid) from None
            with self.lock:
                self.loads += 1
                if key in self.heads:
                    self.bytes -= self.size(self.heads.pop(key))
                self.heads[key] = head
                self.bytes += self.size(head)
                while self.bytes > self.capacity and len(self.heads) > 1:
                    self.bytes -= self.size(self.heads.popitem(last=False)[1])
                self.failed.pop(key, None)
            return head
        finally:
            gate.lock.release()
            self._leave(key, gate)

    def _leave(self, key, gate):
        with self.lock:
            gate.refs -= 1
            if gate.refs == 0 and self.loading.get(key) is gate:
                del self.loading[key]

    def _raise_if_failed(self, key):
        failed = self.failed.get(key)
        if failed is not None:
            if self.clock() < failed[0]:
                raise HeadUnavailable("this router version could not be loaded", failed[1])
            del self.failed[key]


# --------------------------------------------------------------------------- prompts


def prompt_messages(messages):
    """The conversation up to the trailing assistant turns, as the recipe trains on it. OpenAI's
    ``developer`` role is a system prompt: grad's trace import and trainer endpoint map it so."""
    messages = [dict(m, role="system") if m.get("role") == "developer" else m for m in messages]
    cut = len(messages)
    while cut and messages[cut - 1].get("role") == "assistant":
        cut -= 1
    if not cut:
        raise InvalidRequest("state must contain a non-assistant message")
    return messages[:cut]


def check_text_only(messages):
    for message in messages:
        content = message.get("content")
        if isinstance(content, list) and any(
            not isinstance(part, dict) or part.get("type") != "text" for part in content
        ):
            raise InvalidRequest("routers take text messages only; image, audio and file parts are not supported")


def render(cfg, messages):
    """grad's rendering of the prompt with the bundle's template and the generation header."""
    check_text_only(messages)
    try:
        return render_chat(
            prompt_messages(messages),
            record_id="request",
            train_on="last",
            thinking=cfg.get("thinking", "auto"),
            preserve_thinking=bool(cfg.get("preserve_thinking", False)),
            template_revision=cfg["template_revision"],
            add_generation_prompt=True,
        )
    except (RecipeDataError, RecipeConfigError) as exc:
        raise InvalidRequest(f"messages cannot be rendered: {exc}") from None


def prompt_ids(tokenizer, cfg, messages):
    """Token IDs exactly as RouterTask._encode builds them: the rendered prompt tokenized
    without special tokens, keeping the last max_seq_len tokens."""
    ids = tokenize_rendered(render(cfg, messages), tokenizer).input_ids
    return [int(i) for i in ids[-cfg["max_seq_len"]:]]


# --------------------------------------------------------------------------- micro-batching


def padded_width(length):
    """Prompts pad to multiples of 64 tokens up to 4,096 and of 1,024 above: the kernels
    compile again for some long widths (about 9 s each on an H100), so long passes only use
    the 28 widths the warmup has seen."""
    multiple = PAD_MULTIPLE if length <= LONG_WIDTH else LONG_MULTIPLE
    return -(-length // multiple) * multiple


@dataclasses.dataclass(eq=False)
class Job:
    tenant: str
    ids: list
    future: concurrent.futures.Future
    enqueued: float
    head: object = None  # applied to this job's feature row after the shared pass


def power_of_two_chunks(jobs):
    """Runs of 64, 32, ..., 1 jobs: flash-linear-attention autotunes some kernels per batch
    size (about 0.7 s on an H100 for each new one), so passes only ever use the sizes the
    warmup has seen."""
    chunks, start = [], 0
    while start < len(jobs):
        size = 1 << ((len(jobs) - start).bit_length() - 1)
        chunks.append(jobs[start:start + size])
        start += size
    return chunks


def passes(batch):
    """A batch's forward passes: similar lengths together, each pass a power of two in size,
    or small enough to fill up to one."""
    for group in split_by_length(batch):
        width = padded_width(max(len(j.ids) for j in group))
        if (1 << (len(group) - 1).bit_length()) * width <= FILL_ROWS_TOKENS:
            yield group
        else:
            yield from power_of_two_chunks(group)


def split_by_length(jobs):
    """One batch as forward passes of similar length: sorted, and cut wherever a pass would be
    more than twice the tokens of running each prompt alone at its own padded width. A causal
    model's right padding never changes earlier positions, so how a batch is cut changes cost,
    not features."""
    groups, current, alone = [], [], 0
    for job in sorted(jobs, key=lambda j: len(j.ids)):
        width = padded_width(len(job.ids))
        if current and width * (len(current) + 1) > 2 * (alone + width):
            groups.append(current)
            current, alone = [], 0
        current.append(job)
        alone += width
    return groups + [current] if current else groups


class Batcher:
    """One GPU thread runs the backbone over requests from every router and tenant at once.

    A batch starts as soon as the GPU is free, so a lone request never waits for company. It is
    filled fairly: the tenant (workspace) with the fewest tokens served among those waiting
    goes next, and a tenant that was idle joins at the least-served waiting tenant's count, so
    nobody banks credit. Queues are bounded overall and per tenant (``Busy``, 429), a request
    that waits ``queue_timeout`` for the GPU is answered 503, and a batch holds at most
    ``max_batch`` requests and ``max_batch_tokens`` padded tokens. A forward error fails the
    batch and everything queued, and the runtime then needs a restart.
    """

    def __init__(self, forward, *, max_batch=MAX_BATCH, max_batch_tokens=MAX_BATCH_TOKENS,
                 max_queued=MAX_QUEUED, max_queued_per_tenant=MAX_QUEUED_PER_TENANT,
                 queue_timeout=QUEUE_TIMEOUT_SECONDS, clock=time.monotonic):
        self.forward, self.clock = forward, clock
        self.max_batch, self.max_batch_tokens, self.queue_timeout = max_batch, max_batch_tokens, queue_timeout
        self.max_queued, self.max_queued_per_tenant = max_queued, max_queued_per_tenant
        self.cond = threading.Condition()
        self.queues = {}  # tenant -> deque of Jobs, only while it has some
        # Requests admitted per tenant and not yet taken into a batch: rendering or queued.
        # The bounds apply here, before any rendering, so a flood is refused for the price of
        # parsing its request line.
        self.pending = collections.Counter()
        self.served = {}  # tenant -> tokens served while waiting (start-time fair queueing)
        self.queued = 0
        self.healthy = True
        self.thread = None
        self.stats = collections.Counter()

    def start(self):
        if self.thread is None:
            self.thread = threading.Thread(target=self._run, name="router-gpu", daemon=True)
            self.thread.start()
        return self

    def admit(self, tenant):
        """Reserve a place for a request before it renders; ``submit(..., admitted=True)`` or
        ``withdraw`` ends the reservation."""
        with self.cond:
            if not self.healthy:
                raise RuntimeError("runtime requires restart")
            if sum(self.pending.values()) >= self.max_queued:
                self.stats["rejected_full"] += 1
                raise Busy("runtime busy")
            if self.pending[tenant] >= self.max_queued_per_tenant:
                self.stats["rejected_tenant"] += 1
                raise Busy("too many requests queued for this workspace")
            self.pending[tenant] += 1

    def withdraw(self, tenant):
        with self.cond:
            self._settle(tenant)

    def _settle(self, tenant):
        self.pending[tenant] -= 1
        if self.pending[tenant] <= 0:
            del self.pending[tenant]

    def submit(self, tenant, ids, admitted=False, head=None):
        """Queue a prompt; the future gives its head's logits, or its feature row without a head."""
        if not admitted:
            self.admit(tenant)
        future = concurrent.futures.Future()
        with self.cond:
            if not self.healthy:
                self._settle(tenant)
                raise RuntimeError("runtime requires restart")
            queue = self.queues.get(tenant)
            if queue is None:
                queue = self.queues[tenant] = collections.deque()
                self.served[tenant] = min(self.served.values(), default=0)
            queue.append(Job(tenant, ids, future, self.clock(), head))
            self.queued += 1
            self.cond.notify()
        return future

    def _pop(self, tenant):
        queue = self.queues[tenant]
        job = queue.popleft()
        self.queued -= 1
        self._settle(tenant)
        if not queue:
            del self.queues[tenant], self.served[tenant]
        return job

    def _expire(self):
        now = self.clock()
        for tenant in list(self.queues):
            queue = self.queues.get(tenant)
            while queue and (queue[0].future.cancelled() or now - queue[0].enqueued > self.queue_timeout):
                job = self._pop(tenant)
                if job.future.set_running_or_notify_cancel():
                    self.stats["timeouts"] += 1
                    job.future.set_exception(Busy("the router waited too long for the GPU", 503))
                queue = self.queues.get(tenant)

    def take(self):
        """The next batch, fair by tokens across tenants. Holds the lock."""
        with self.cond:
            self._expire()
            batch, width = [], 0
            while len(batch) < self.max_batch and self.queues:
                for _, tenant in sorted((served, tenant) for tenant, served in self.served.items()):
                    grown = max(width, padded_width(len(self.queues[tenant][0].ids)))
                    if not batch or grown * (len(batch) + 1) <= self.max_batch_tokens:
                        break
                else:
                    break
                served = self.served[tenant]
                job = self._pop(tenant)
                if not job.future.set_running_or_notify_cancel():
                    continue  # the client went away while it waited
                if tenant in self.served:
                    self.served[tenant] = served + len(job.ids)
                batch.append(job)
                width = grown
            return batch

    def run_batch(self, batch):
        self.stats["batches"] += 1
        self.stats["requests"] += len(batch)
        for group in passes(batch):
            width = padded_width(max(len(j.ids) for j in group))
            rows = [j.ids for j in group]
            filled = 1 << (len(rows) - 1).bit_length()
            if filled * width <= FILL_ROWS_TOKENS:
                rows += [rows[0]] * (filled - len(rows))
            self.stats["forward_passes"] += 1
            self.stats["real_tokens"] += sum(len(j.ids) for j in group)
            self.stats["padded_tokens"] += width * len(rows)
            try:
                features = self.forward(rows, width)
            except BaseException as exc:
                self._fail(batch, exc)
                return False
            # Each router version's head runs once over its rows of the pass.
            by_head = collections.defaultdict(list)
            for row, job in enumerate(group):
                by_head[id(job.head)].append(row)
            for rows_of_head in by_head.values():
                head = group[rows_of_head[0]].head
                try:
                    results = head.apply(features, rows_of_head) if head is not None else [
                        features[row] for row in rows_of_head]
                except Exception as exc:  # one router's head must not fail the others
                    log.error("head_failed error=%s: %s", type(exc).__name__, exc)
                    for row in rows_of_head:
                        group[row].future.set_exception(RuntimeError("router head failed"))
                    continue
                for row, result in zip(rows_of_head, results):
                    group[row].future.set_result(result)
        return True

    def _fail(self, batch, exc):
        log.error("backbone_failed error=%s: %s", type(exc).__name__, exc)
        error = RuntimeError("inference failed; runtime requires restart")
        with self.cond:
            self.healthy = False
            while self.queues:
                job = self._pop(next(iter(self.queues)))
                if job.future.set_running_or_notify_cancel():
                    job.future.set_exception(error)
        for job in batch:
            if not job.future.done():
                job.future.set_exception(error)

    def _run(self):
        while self.healthy:
            with self.cond:
                if not self.queued:
                    self.cond.wait(timeout=0.5)
                    continue
            batch = self.take()
            if batch and not self.run_batch(batch):
                return


@dataclasses.dataclass(frozen=True)
class Prepared:
    model: str
    workspace_id: str
    question: str
    offered: list
    head: Head
    ids: list


# --------------------------------------------------------------------------- requests


class CanaryHead:
    """Answers the runtime's base name, which the gateway forwards only for the platform's own
    replica verification (a targeted request from the verification workspace; #167). The worker
    verifies every new runtime process with a fixed SystemOne request before it is Ready. A
    router has no head for it, so the state's JSON runs through the shared backbone like any
    prompt, and the answer is the first offered option if the features are finite. It is a
    liveness check of the full serving path, not a routing decision."""

    config = {"template_revision": "qwen3.5@1", "thinking": "auto", "max_seq_len": 4096}
    nbytes = 0

    @staticmethod
    def apply(features, rows):
        out = []
        for row in rows:
            value = features[row]
            try:
                out.append(bool(value.isfinite().all()))
            except AttributeError:
                out.append(all(math.isfinite(v) for v in value))
        return out


CANARY = CanaryHead()


def validate_canary(data):
    """A base-name request: any JSON state and one choice question."""
    if not isinstance(data, dict) or set(data) - {"model", "state", "questions", "priority"}:
        raise InvalidRequest("unknown request fields or invalid object")
    questions = data.get("questions")
    if not isinstance(questions, dict) or len(questions) != 1:
        raise InvalidRequest("a router answers exactly one choice question")
    (name, question), = questions.items()
    criteria = question.get("criteria") if isinstance(question, dict) else None
    if question.get("type") != "choice" or not isinstance(criteria, dict) or not 1 <= len(criteria) <= MAX_OPTIONS:
        raise InvalidRequest("a router answers a choice question")
    state = json.dumps(data.get("state"), sort_keys=True, ensure_ascii=False, allow_nan=False)
    return name, list(criteria), [{"role": "user", "content": state}]


def validate(data):
    """The closed SystemOne envelope for a router: chat messages and one choice question."""
    if not isinstance(data, dict) or set(data) - {"model", "state", "questions", "priority"}:
        raise InvalidRequest("unknown request fields or invalid object")
    match = RUNTIME_NAME.match(data.get("model") or "") if isinstance(data.get("model"), str) else None
    if not match:
        raise InvalidRequest("model must be a router version's runtime name")
    priority = data.get("priority", 0)
    if type(priority) is not int or priority not in PRIORITIES:
        raise InvalidRequest(f"priority must be an integer in {PRIORITIES}")
    state = data.get("state")
    if not isinstance(state, list) or not state or not all(
        isinstance(m, dict) and m.get("role") in ("system", "developer", "user", "assistant", "tool") for m in state
    ):
        raise InvalidRequest("a router's state is the chat messages array, each with a role")
    questions = data.get("questions")
    if not isinstance(questions, dict) or len(questions) != 1:
        raise InvalidRequest("a router answers exactly one choice question")
    (name, question), = questions.items()
    if not 0 < len(name) <= MAX_NAME or not isinstance(question, dict) or set(question) - {"type", "instructions", "criteria"}:
        raise InvalidRequest("invalid question")
    criteria = question.get("criteria")
    if question.get("type") != "choice" or not isinstance(criteria, dict) or not 1 <= len(criteria) <= MAX_OPTIONS:
        raise InvalidRequest("a router answers a choice question whose options are candidate models")
    stack = [(data, 0)]
    while stack:
        value, depth = stack.pop()
        if depth > MAX_DEPTH:
            raise InvalidRequest(f"JSON nesting exceeds {MAX_DEPTH} levels")
        if isinstance(value, dict):
            stack.extend((item, depth + 1) for item in value.values())
        elif isinstance(value, list):
            stack.extend((item, depth + 1) for item in value)
        elif isinstance(value, float) and not math.isfinite(value):
            raise InvalidRequest("JSON numbers must be finite")
    # Instructions and option descriptions are ignored: a router has no text-conditioned question.
    return match.group(1), match.group(2), name, list(criteria), state


class Engine:
    model = SERVED_MODEL

    def __init__(self, tokenizer, forward, heads, **batching):
        self.tokenizer, self.heads = tokenizer, heads
        self.batcher = Batcher(forward, **batching).start()

    @property
    def healthy(self):
        return self.batcher.healthy

    def probe(self, workspace_id, version_id):
        """Qualification: load the version's head and answer a canary over every candidate."""
        head = self.heads.get(workspace_id, version_id)
        out = self.answer({
            "model": f"{workspace_id}/{version_id}",
            "state": [{"role": "user", "content": "Route this qualification request."}],
            "questions": {"model": {"type": "choice", "criteria": {name: None for name in head.candidates}}},
        })
        if out["answers"]["model"]["choice"] not in head.candidates:
            raise RuntimeError("router probe chose an unknown candidate")

    def prepare(self, data):
        """Validate, load the version's head and tokenize (CPU, off the event loop)."""
        if not self.healthy:
            raise RuntimeError("runtime requires restart")
        if isinstance(data, dict) and data.get("model") == SERVED_MODEL:
            name, offered, state = validate_canary(data)
            ids = prompt_ids(self.tokenizer, CANARY.config, state)
            return Prepared(SERVED_MODEL, "", name, offered, CANARY, ids)
        workspace_id, version_id, name, offered, state = validate(data)
        head = self.heads.get(workspace_id, version_id)
        unknown = [m for m in offered if m not in head.candidates]
        if unknown:
            raise InvalidRequest(
                f"unknown candidate {', '.join(unknown)}: this router chooses among {', '.join(head.candidates)}")
        return Prepared(data["model"], workspace_id, name, offered, head, prompt_ids(self.tokenizer, head.config, state))

    def submit(self, prepared, admitted=False):
        """Queue the prompt for the shared backbone; the future gives its head's logits."""
        return self.batcher.submit(prepared.workspace_id, prepared.ids, admitted, prepared.head)

    @staticmethod
    def finish(prepared, logits, started):
        head = prepared.head
        if head is CANARY:
            if logits is not True:
                raise RuntimeError("invalid backbone output")
            first = prepared.offered[0]
            decision = {"choice": first, "confidence": 1.0,
                        "probabilities": {name: float(name == first) for name in prepared.offered}}
        else:
            decision = head.policy.decide(logits, allowed=prepared.offered)
        values = [decision["confidence"], *decision["probabilities"].values()]
        if not all(math.isfinite(v) and 0 <= v <= 1 for v in values):
            raise RuntimeError("invalid router output")
        return {
            "model": prepared.model,
            "answers": {prepared.question: {"type": "choice", **decision}},
            "usage": {"input_tokens": len(prepared.ids), "cached_input_tokens": 0, "output_tokens": 0},
            # Queueing and the batched forward pass.
            "latency_ms": round((time.perf_counter() - started) * 1000, 3),
        }

    def answer(self, data, timeout=None):
        prepared = self.prepare(data)
        started = time.perf_counter()
        return self.finish(prepared, self.submit(prepared).result(timeout), started)


# --------------------------------------------------------------------------- HTTP


class App:
    """Bounded ASGI: up to MAX_ACTIVE requests in flight. They render on a small thread pool,
    then wait without a thread for the engine's micro-batcher."""

    def __init__(self, engine, token=None, max_active=MAX_ACTIVE, render_threads=RENDER_THREADS):
        self.engine = engine
        self.render_pool = concurrent.futures.ThreadPoolExecutor(render_threads, thread_name_prefix="router-render")
        self.renders = {}  # tenant -> [asyncio.Semaphore, requests holding or waiting on it]
        self.token_digest = hashlib.sha256(token).digest() if token is not None else None
        self.slots = threading.BoundedSemaphore(max_active)
        self.max_active = max_active
        self.active = 0
        self.counter = threading.Lock()
        self.busy_rejections = 0

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self._lifespan(receive, send)
        if scope["type"] != "http":
            return
        headers, path, method = scope.get("headers", []), scope["path"], scope["method"]
        if not self._authorized(headers):
            return await respond_error(send, 401, "unauthorized")
        if path == "/health" and method == "GET":
            if not self.engine.healthy:
                return await respond_error(send, 503, "runtime requires restart")
            return await respond_json(send, 200, {"status": "ok", "model": self.engine.model})
        if path == "/v1/models" and method == "GET":
            return await respond_json(send, 200, {"models": [{"id": self.engine.model}]})
        if path == "/metrics" and method == "GET":
            return await respond_text(send, 200, self._metrics())
        if path == "/internal/adapters/probe" and method == "POST":
            # A probe takes a request slot: it loads a head and runs the GPU like a request.
            if not self._admit():
                return await respond_error(send, 429, "runtime busy")
            try:
                return await self._probe(headers, receive, send)
            finally:
                self._release()
        if path != "/v1/systemone":
            return await respond_error(send, 404, "not found")
        if method != "POST":
            return await respond_error(send, 405, "method not allowed")
        if not self._admit():
            return await respond_error(send, 429, "runtime busy")
        try:
            data = await self._read_json(headers, receive)
            if data is not None:
                await self._infer(send, data)
        except HttpError as exc:
            await respond_error(send, exc.status, exc.message)
        finally:
            self._release()

    async def _probe(self, headers, receive, send):
        """The adapter loader's probe contract: {name: version UUID, workspace_id} -> {ready: true}."""
        try:
            body = await self._read_json(headers, receive)
        except HttpError as exc:
            return await respond_error(send, exc.status, exc.message)
        uuid = re.compile(rf"^{UUID}$")
        if (not isinstance(body, dict) or not isinstance(body.get("name"), str) or not uuid.match(body["name"])
                or not isinstance(body.get("workspace_id"), str) or not uuid.match(body["workspace_id"])):
            return await respond_json(send, 422, {"error": "invalid_adapter"})
        try:
            await asyncio.to_thread(self.engine.probe, body["workspace_id"], body["name"])
        except HeadUnavailable as exc:
            return await respond_json(send, 422 if exc.invalid else 503,
                                      {"error": "invalid_adapter" if exc.invalid else "adapter_unavailable"})
        except InvalidRequest:
            return await respond_json(send, 422, {"error": "invalid_adapter"})
        except Exception:
            return await respond_json(send, 503, {"error": "preparation_failed"})
        await respond_json(send, 200, {"ready": True})

    def _admit(self):
        if not self.slots.acquire(blocking=False):
            with self.counter:
                self.busy_rejections += 1
            return False
        with self.counter:
            self.active += 1
        return True

    def _release(self):
        with self.counter:
            self.active -= 1
        self.slots.release()

    async def _lifespan(self, receive, send):
        while True:
            event = await receive()
            if event["type"] == "lifespan.startup":
                await send({"type": "lifespan.startup.complete"})
            elif event["type"] == "lifespan.shutdown":
                self.render_pool.shutdown(wait=False, cancel_futures=True)
                await send({"type": "lifespan.shutdown.complete"})
                return

    def _metrics(self):
        heads, batcher = self.engine.heads, self.engine.batcher
        stats = batcher.stats
        return (
            "# TYPE router_active gauge\n"
            f"router_active {self.active}\n"
            "# TYPE router_busy gauge\n"
            f"router_busy {int(self.active >= self.max_active)}\n"
            "# TYPE router_busy_rejections_total counter\n"
            f"router_busy_rejections_total {self.busy_rejections}\n"
            "# TYPE router_heads gauge\n"
            f"router_heads {len(heads.heads)}\n"
            "# TYPE router_head_loads_total counter\n"
            f"router_head_loads_total {heads.loads}\n"
            "# TYPE router_head_load_failures_total counter\n"
            f"router_head_load_failures_total {heads.failures}\n"
            "# TYPE router_head_bytes gauge\n"
            f"router_head_bytes {heads.bytes}\n"
            "# TYPE router_queued gauge\n"
            f"router_queued {batcher.queued}\n"
            "# TYPE router_queued_tenants gauge\n"
            f"router_queued_tenants {len(batcher.queues)}\n"
            "# TYPE router_queue_rejections_total counter\n"
            f"router_queue_rejections_total{{reason=\"full\"}} {stats['rejected_full']}\n"
            f"router_queue_rejections_total{{reason=\"tenant\"}} {stats['rejected_tenant']}\n"
            "# TYPE router_queue_timeouts_total counter\n"
            f"router_queue_timeouts_total {stats['timeouts']}\n"
            "# TYPE router_batches_total counter\n"
            f"router_batches_total {stats['batches']}\n"
            "# TYPE router_batched_requests_total counter\n"
            f"router_batched_requests_total {stats['requests']}\n"
            "# TYPE router_forward_passes_total counter\n"
            f"router_forward_passes_total {stats['forward_passes']}\n"
            "# TYPE router_tokens_total counter\n"
            f"router_tokens_total{{kind=\"real\"}} {stats['real_tokens']}\n"
            f"router_tokens_total{{kind=\"padded\"}} {stats['padded_tokens']}\n"
        )

    def _authorized(self, headers):
        if self.token_digest is None:
            return True
        values = [v for k, v in headers if k.lower() == b"authorization"]
        value = values[0] if len(values) == 1 else b""
        provided = value[7:] if value.startswith(b"Bearer ") else b""
        return hmac.compare_digest(hashlib.sha256(provided).digest(), self.token_digest)

    async def _read_json(self, headers, receive):
        header_map = dict(headers)
        if header_map.get(b"content-type", b"").split(b";", 1)[0].strip() != b"application/json":
            raise HttpError(415, "application/json required")
        length = header_map.get(b"content-length", b"0")
        if not length.isdigit():
            raise HttpError(400, "invalid content-length")
        if int(length) > MAX_BODY:
            raise HttpError(413, "body exceeds 8 MiB")
        body = bytearray()
        try:
            async with asyncio.timeout(BODY_READ_TIMEOUT_SECONDS):
                while True:
                    event = await receive()
                    if event["type"] == "http.disconnect":
                        return None
                    body.extend(event.get("body", b""))
                    if len(body) > MAX_BODY:
                        raise HttpError(413, "body exceeds 8 MiB")
                    if not event.get("more_body", False):
                        break
        except TimeoutError:
            raise HttpError(408, "body read timeout") from None
        try:
            return json.loads(body, object_pairs_hook=_object)
        except Exception:
            raise HttpError(422, "invalid request") from None

    async def _infer(self, send, data):
        loop = asyncio.get_running_loop()
        model = data.get("model") if isinstance(data, dict) else None
        match = RUNTIME_NAME.match(model) if isinstance(model, str) else None
        tenant = match.group(1) if match else ""
        batcher = self.engine.batcher
        try:
            batcher.admit(tenant)  # per-tenant bounds before any rendering
        except Busy as exc:
            return await respond_error(send, exc.status, str(exc))
        except Exception:
            return await respond_error(send, 500, "inference failed")
        submitted = False
        try:
            async with self._render_slot(tenant):
                prepared = await loop.run_in_executor(self.render_pool, self.engine.prepare, data)
            started = time.perf_counter()
            submitted = True  # from here the batcher owns the reservation, even if submit fails
            future = self.engine.submit(prepared, admitted=True)
            # Cancelling this await (the client went away) cancels the queued job too.
            logits = await asyncio.wrap_future(future)
            result = self.engine.finish(prepared, logits, started)
        except InvalidRequest as exc:
            return await respond_error(send, 422, str(exc))
        except HeadUnavailable as exc:
            return await respond_error(send, 503, str(exc))
        except Busy as exc:
            return await respond_error(send, exc.status, str(exc))
        except Exception as exc:
            log.error("inference_failed error=%s", type(exc).__name__)
            return await respond_error(send, 500, "inference failed")
        finally:
            if not submitted:
                batcher.withdraw(tenant)
        await respond_json(send, 200, result)

    @contextlib.asynccontextmanager
    async def _render_slot(self, tenant):
        """At most RENDERS_PER_TENANT renders per tenant: one tenant's burst waits here, on the
        event loop, instead of filling the render threads ahead of everyone else."""
        slot = self.renders.setdefault(tenant, [asyncio.Semaphore(RENDERS_PER_TENANT), 0])
        slot[1] += 1
        try:
            async with slot[0]:
                yield
        finally:
            slot[1] -= 1
            if not slot[1]:
                del self.renders[tenant]


# --------------------------------------------------------------------------- production loading


MAX_DISK_BUNDLES = 2048  # Extracted bundles kept on disk, about 0.3 MB each on the 0.6B backbone.


class BundleCache:
    """Extracted bundles on disk, at most ``keep`` of them, least recently used out. A directory a
    load is still parsing is never pruned: loads ``use`` it and ``release`` it after parsing, and
    pruning and taking a directory into use share one lock."""

    def __init__(self, root, keep=MAX_DISK_BUNDLES):
        self.root, self.keep = Path(root), keep
        self.lock = threading.Lock()
        self.in_use = collections.Counter()

    def use(self, directory):
        with self.lock:
            self.in_use[Path(directory).name] += 1
            os.utime(directory)
        return directory

    def use_existing(self, directory):
        """Take a verified bundle on disk into use; False when there is none."""
        with self.lock:
            if not (Path(directory) / ".verified.json").is_file():
                return False
            self.in_use[Path(directory).name] += 1
            os.utime(directory)
            return True

    def release(self, directory):
        with self.lock:
            name = Path(directory).name
            self.in_use[name] -= 1
            if self.in_use[name] <= 0:
                del self.in_use[name]

    def prune(self):
        import shutil

        with self.lock:
            bundles = sorted((p for p in self.root.iterdir() if p.is_dir() and not p.name.endswith(".partial")),
                             key=lambda p: p.stat().st_mtime)
            for stale in bundles[: max(0, len(bundles) - self.keep)]:
                if stale.name not in self.in_use:
                    shutil.rmtree(stale, ignore_errors=True)


def bundle_fetcher(api_base_url, root, allowed_hosts, max_bytes=16 * 1024 * 1024,
                   deadline_seconds=BUNDLE_FETCH_SECONDS, keep=MAX_DISK_BUNDLES):
    """Fetch a version's bundle through the adapter grant path and verify it (inference/lora).

    Only the extracted, verified head and config stay on disk (the archive is deleted), and
    at most ``keep`` versions are kept, least recently used first out."""
    import shutil

    import artifacts
    import grants

    resolve = grants.resolver(api_base_url)
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    cache = BundleCache(root, keep)

    def fetch(workspace_id, version_id):
        deadline = time.monotonic() + deadline_seconds
        grant = resolve(version_id, workspace_id, deadline=deadline)
        adapter = grant["version"]["adapter"]
        if grant["version"]["id"] != version_id or adapter.get("format") != "router_bundle":
            raise ValueError("the grant is not this router version")
        destination = root / artifacts.cache_key(grant["version"])
        verified = destination / ".verified.json"
        if cache.use_existing(destination):  # Taken into use first, so pruning cannot race the check.
            try:
                record = artifacts.strict_json(verified.read_bytes())
                if record.get("sha256") == adapter["sha256"] and all(
                    artifacts.file_hash(destination / name, deadline) == digest
                    for name, digest in record.get("files", {}).items()
                ):
                    return destination, adapter
            except (OSError, ValueError):
                pass
            cache.release(destination)
        staging = root / (destination.name + ".partial")
        shutil.rmtree(staging, ignore_errors=True)
        shutil.rmtree(destination, ignore_errors=True)
        staging.mkdir(mode=0o700)
        try:
            archive = staging / "archive.tar.gz"
            artifacts.download(grant, archive, allowed_hosts, deadline)
            if archive.stat().st_size != adapter["size_bytes"] or artifacts.file_hash(archive, deadline) != adapter["sha256"]:
                raise ValueError("archive integrity mismatch")
            artifacts.extract(archive, staging, max_bytes, deadline=deadline, payload=HEAD_FILES, grad=True,
                              adapter_format="router_bundle")
            archive.unlink()
            files = {path.name: artifacts.file_hash(path, deadline) for path in staging.iterdir()}
            (staging / ".verified.json").write_text(json.dumps({"sha256": adapter["sha256"], "files": files}))
            staging.rename(destination)
        finally:
            shutil.rmtree(staging, ignore_errors=True)
        cache.use(destination)
        cache.prune()
        return destination, adapter

    fetch.release = lambda found: cache.release(found[0])
    return fetch


def load_backbone(repository, revision, layer, device, dtype_name, cache, require_fast_kernels=True):
    """The pinned backbone cut after decoder layer ``layer``, as the router recipe builds it.

    Qwen3.5 is published as a multimodal checkpoint: the text config keeps its first ``layer``
    decoder layers (and their layer types), the vision tower and LM head are dropped, and the
    final norm is replaced by the identity, so the feature is the raw residual stream after
    layer ``layer`` (Hugging Face ``hidden_states[layer]``) at the last real token. Gated
    DeltaNet layers run on flash-linear-attention's kernels; without them the runtime refuses
    to start unless ``require_fast_kernels`` is off (the torch fallback is many times slower).

    Returns the spec, the tokenizer and ``forward(sequences, width)``: right-padded batches,
    as the recipe encodes them, giving one float32 feature row per sequence on the device."""
    import torch
    from huggingface_hub import snapshot_download
    import transformers
    from transformers import AutoConfig, AutoTokenizer

    path = snapshot_download(repository, revision=revision, cache_dir=cache,
                             allow_patterns=["*.json", "*.safetensors", "*.txt", "*.jinja", "merges.txt"])
    tokenizer = AutoTokenizer.from_pretrained(path)
    config = AutoConfig.from_pretrained(path)
    text = config.get_text_config()
    if not 0 < layer <= text.num_hidden_layers:
        raise ValueError(f"layer {layer} is outside 1..{text.num_hidden_layers}")
    text.num_hidden_layers = layer
    if getattr(text, "layer_types", None):
        text.layer_types = list(text.layer_types)[:layer]
    # As grad's torch_common.load_text_prefix: the checkpoint's own architecture with the cut
    # config, so weights of layers past the cut are never materialized.
    multimodal = text is not config
    model = getattr(transformers, config.architectures[0]).from_pretrained(
        path, config=config, dtype=getattr(torch, dtype_name),
        attn_implementation={"text_config": "sdpa"} if multimodal else "sdpa")
    lm = model.model.language_model if multimodal else model.model
    lm.norm = torch.nn.Identity()
    lm.config.use_cache = False
    del model
    lm = lm.to(device).eval().requires_grad_(False)
    fast = fast_kernels(lm)
    if fast is False and require_fast_kernels:
        raise RuntimeError("Gated DeltaNet layers would run on the torch fallback: install fla-core")
    hidden = int(text.hidden_size)
    pad_id = int(tokenizer.pad_token_id if tokenizer.pad_token_id is not None else 0)
    log.info("backbone_loaded repository=%s revision=%s layer=%d fast_kernels=%s", repository, revision, layer, fast)

    @torch.inference_mode()
    def forward(sequences, width):
        ids = torch.full((len(sequences), width), pad_id, dtype=torch.long)
        mask = torch.zeros((len(sequences), width), dtype=torch.long)
        for row, seq in enumerate(sequences):
            ids[row, : len(seq)] = torch.tensor(seq, dtype=torch.long)
            mask[row, : len(seq)] = 1
        ids, mask = ids.to(device, non_blocking=True), mask.to(device, non_blocking=True)
        states = lm(input_ids=ids, attention_mask=mask, use_cache=False).last_hidden_state
        last = torch.tensor([len(seq) - 1 for seq in sequences], device=device)
        # Float32 on the device, as RouterTask.pooled hands features to the head.
        return states[torch.arange(len(sequences), device=device), last].float()

    return BackboneSpec(repository, revision, hidden, layer), tokenizer, forward


def fast_kernels(lm):
    """Whether the Gated DeltaNet layers use flash-linear-attention (None: the model has none)."""
    found = None
    for module in lm.modules():
        kernel = getattr(module, "chunk_gated_delta_rule", None)
        if kernel is not None:
            fast = getattr(kernel, "__module__", "").startswith("fla.")
            found = fast if found is None else found and fast
    return found


WARMUP = [{"role": "system", "content": "You route requests."}, {"role": "user", "content": "Warm up the backbone."}]


def warmup_shapes(max_batch=MAX_BATCH, max_batch_tokens=MAX_BATCH_TOKENS):
    """Every (rows, width) class a pass can have, so no request waits for a kernel to compile
    or autotune: power-of-two row counts at power-of-two widths within the batch budget, and
    each long width alone (and in pairs within the budget)."""
    shapes, rows = [], 1
    while rows <= max_batch:
        width = PAD_MULTIPLE
        while width <= LONG_WIDTH and rows * width <= max(max_batch_tokens, FILL_ROWS_TOKENS):
            shapes.append((rows, width))
            width *= 2
        rows *= 2
    for width in range(LONG_WIDTH + LONG_MULTIPLE, MAX_TOKENS + 1, LONG_MULTIPLE):
        shapes.append((1, width))
        if 2 * width <= max_batch_tokens:
            shapes.append((2, width))
    return shapes


def warm(tokenizer, forward, backbone, template_revision="qwen3.5@1", shapes=None):
    """Forward passes over every shape class traffic can bring (compiled kernels are cached on
    disk, so this is slow only on a fresh host), and a finite feature for a real prompt."""
    import torch

    cfg = {"template_revision": template_revision, "thinking": "auto", "max_seq_len": 512}
    ids = prompt_ids(tokenizer, cfg, WARMUP)
    started = time.monotonic()
    for count, width in shapes or warmup_shapes():
        forward([(ids * (width // len(ids) + 1))[:width]] * count, width)
    features = forward([ids], padded_width(len(ids)))[0]
    if tuple(features.shape) != (backbone.hidden_size,) or not bool(torch.isfinite(features).all()):
        raise RuntimeError("backbone warmup produced invalid features")
    log.info("backbone_warm seconds=%.1f", time.monotonic() - started)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--token-file", type=Path)
    parser.add_argument("--backbone", help="Hugging Face repository of the frozen backbone")
    parser.add_argument("--backbone-revision")
    parser.add_argument("--layer", type=int, help="decoder layers to run; the feature is the residual after them")
    parser.add_argument("--backbone-file", type=Path,
                        help="JSON {repository, revision, layer}: the bundle's pinned backbone (instead of the flags)")
    parser.add_argument("--device", default="cuda", choices=("cuda", "cpu"))
    parser.add_argument("--dtype", default="bfloat16", choices=("bfloat16", "float32"))
    parser.add_argument("--allow-slow-kernels", action="store_true",
                        help="Start without flash-linear-attention (CPU tests only)")
    parser.add_argument("--max-active", type=int, default=MAX_ACTIVE)
    parser.add_argument("--max-batch", type=int, default=MAX_BATCH)
    parser.add_argument("--max-batch-tokens", type=int, default=MAX_BATCH_TOKENS)
    parser.add_argument("--max-queued", type=int, default=MAX_QUEUED)
    parser.add_argument("--max-queued-per-tenant", type=int, default=MAX_QUEUED_PER_TENANT)
    parser.add_argument("--bundle-dir", type=Path)
    parser.add_argument("--local-bundles", type=Path,
                        help="Test only: read <dir>/<version UUID>/ instead of fetching grants")
    args = parser.parse_args()
    if args.backbone_file:
        pinned = json.loads(args.backbone_file.read_text())
        args.backbone, args.backbone_revision, args.layer = pinned["repository"], pinned["revision"], pinned["layer"]
    if (not args.backbone or not re.fullmatch(r"[0-9a-f]{40}", args.backbone_revision or "")
            or type(args.layer) is not int or args.layer < 1):
        parser.error("pass --backbone, a 40-hex --backbone-revision and --layer, or --backbone-file")
    logging.basicConfig(stream=sys.stderr, level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    token = read_token(args.token_file) if args.token_file else None
    cache = os.environ.get("HF_HOME", str(Path.home() / ".cache/huggingface"))
    backbone, tokenizer, forward = load_backbone(args.backbone, args.backbone_revision, args.layer, args.device,
                                                 args.dtype, cache, require_fast_kernels=not args.allow_slow_kernels)
    if args.local_bundles:
        fetch = lambda workspace_id, version_id: args.local_bundles / version_id  # noqa: E731
    else:
        sys.path.insert(0, str(Path(__file__).resolve().parent / "lora"))
        hosts = frozenset(h for h in os.environ.get("LORA_DOWNLOAD_HOSTS", "").split(",") if h)
        # The host agent makes only the allocation's lora/ directory writable by the runtime user.
        bundle_dir = args.bundle_dir or Path(os.environ.get("GRADIATED_RUNTIME_DIR", ".")) / "lora" / "router-heads"
        fetch = bundle_fetcher(os.environ["GRADIATED_API_BASE_URL"], bundle_dir, hosts)
    warm(tokenizer, forward, backbone, shapes=warmup_shapes(args.max_batch, args.max_batch_tokens))
    heads = HeadStore(fetch, backbone, loader=functools.partial(load_head, device=args.device))
    engine = Engine(tokenizer, forward, heads, max_batch=args.max_batch,
                    max_batch_tokens=args.max_batch_tokens, max_queued=args.max_queued,
                    max_queued_per_tenant=args.max_queued_per_tenant)
    import uvicorn

    uvicorn.run(App(engine, token, max_active=args.max_active), host=args.host, port=args.port, workers=1,
                limit_concurrency=args.max_active + 64, timeout_keep_alive=5, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()

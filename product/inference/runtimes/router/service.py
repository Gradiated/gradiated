"""Router heads on one frozen backbone, served as native SystemOne (docs/ROUTER_SERVING.md).

One process per GPU holds the backbone the router recipe is locked to. Each published
router version adds only its head (``router_head.safetensors``) and ``router_config.json``,
loaded on first use and kept in an LRU. Prompts are rendered by grad's own renderer and the
policy is grad's ``RouterPolicy``, both vendored at one pinned grad commit (``source.json``).
"""
from __future__ import annotations

import argparse
import asyncio
import collections
import dataclasses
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
MAX_ACTIVE = 8
MAX_DEPTH = 32
MAX_OPTIONS = 255
MAX_CANDIDATES = 64  # MAX_ROUTER_CANDIDATES in the contracts: publish refuses more.
# lora/artifacts.py extracts router_head.safetensors under its 1 MiB limit for small files:
# 64 candidates fit up to a 4,080-wide backbone (the locked 0.6B backbone is 1,024 wide).
MAX_HEAD_BYTES = 1024 * 1024 - 4096
MAX_NAME = 200
HEAD_CACHE_BYTES = 512 * 1024 * 1024
FAILED_LOAD_TTL_SECONDS = 30  # A version that failed to load answers 503 at once for this long.
GATE_WAIT_SECONDS = 5  # Concurrent requests wait this long for another request's head load.
BUNDLE_FETCH_SECONDS = 10  # float64 heads: 64 candidates x 1,024 wide is 512 KiB.
HEAD_FILES = ("router_config.json", "router_head.safetensors")
PRIORITIES = (-10, 0, 10)
UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
RUNTIME_NAME = re.compile(rf"^({UUID})/({UUID})$")


class InvalidRequest(Exception):
    pass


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
    candidates = cfg.get("candidates")
    if (not isinstance(candidates, list) or not 2 <= len(candidates) <= MAX_CANDIDATES
            or len(set(candidates)) != len(candidates)
            or not all(isinstance(c, str) and 0 < len(c) <= MAX_NAME for c in candidates)):
        problems.append(f"candidates must be 2 to {MAX_CANDIDATES} distinct names")
    elif type(cfg.get("hidden_size")) is int and len(candidates) * cfg["hidden_size"] * 4 > MAX_HEAD_BYTES:
        problems.append("the head exceeds the 1 MiB the shared bundle extractor allows for it")
    if problems:
        raise ValueError("; ".join(problems))


def check_published(cfg, adapter):
    """The bundle must be the one the version was published with: same candidates and fallback."""
    if adapter is not None and (list(cfg.get("candidates") or []) != list(adapter.get("candidates") or [])
                                or cfg.get("fallback_model") != adapter.get("fallback_model")):
        raise ValueError("router_config.json does not match the published version's candidates and fallback")


@dataclasses.dataclass(frozen=True)
class Head:
    config: dict
    policy: RouterPolicy
    weight: object  # float64 tensor [C, hidden]
    bias: object  # float64 tensor [C]

    @property
    def candidates(self):
        return self.policy.candidates

    def logits(self, pooled):
        return (self.weight @ pooled + self.bias).tolist()

    @property
    def nbytes(self):
        size = getattr(self.weight, "nbytes", None)
        return int(size) + int(self.bias.nbytes) if size is not None else 0


def load_head(found, backbone):
    """``found`` is the bundle directory, or ``(directory, adapter)`` with the published version's
    adapter metadata, whose candidates and fallback the bundle must match."""
    directory, expected = found if isinstance(found, tuple) else (found, None)
    try:
        return _parse_head(Path(directory), backbone, expected)
    except (ValueError, OSError):
        raise  # ValueError: an unservable bundle (422); OSError: the disk, not the bundle (503).
    except Exception as exc:
        # A malformed bundle (bad safetensors, a config of the wrong JSON type, ...) is
        # unservable, not a transient failure.
        raise ValueError(f"malformed router bundle: {type(exc).__name__}: {exc}") from exc


def _parse_head(directory, backbone, expected):
    cfg = json.loads((directory / "router_config.json").read_text(), object_pairs_hook=_object)
    if not isinstance(cfg, dict):
        raise ValueError("router_config.json must be a JSON object")
    check_config(cfg, backbone)
    check_published(cfg, expected)
    policy = RouterPolicy.from_config(cfg)  # validates the policy fields the way grad does

    import torch
    from safetensors.torch import load_file

    tensors = load_file(str(directory / "router_head.safetensors"))
    count = len(cfg["candidates"])
    weight, bias = tensors.get("weight"), tensors.get("bias")
    if (set(tensors) != {"weight", "bias"} or weight.dtype != torch.float32 or bias.dtype != torch.float32
            or tuple(weight.shape) != (count, backbone.hidden_size) or tuple(bias.shape) != (count,)
            or not bool(torch.isfinite(weight).all()) or not bool(torch.isfinite(bias).all())):
        raise ValueError("router_head.safetensors must hold finite F32 weight [C, hidden] and bias [C]")
    if not set(policy.route_order) <= set(policy.candidates):
        raise ValueError("route_order names a model that is not a candidate")
    # The reference loader (docs/ARTIFACT_FORMATS.md) reads heads in float64.
    return Head(cfg, policy, weight.double(), bias.double())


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


# --------------------------------------------------------------------------- requests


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

    def __init__(self, tokenizer, pooled, heads, sync=lambda: None):
        self.tokenizer, self.pooled, self.heads, self.sync = tokenizer, pooled, heads, sync
        self.gpu = threading.Lock()
        self.healthy = True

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

    def answer(self, data):
        if not self.healthy:
            raise RuntimeError("runtime requires restart")
        workspace_id, version_id, name, offered, state = validate(data)
        head = self.heads.get(workspace_id, version_id)
        unknown = [m for m in offered if m not in head.candidates]
        if unknown:
            raise InvalidRequest(
                f"unknown candidate {', '.join(unknown)}: this router chooses among {', '.join(head.candidates)}")
        ids = prompt_ids(self.tokenizer, head.config, state)
        started = time.perf_counter()
        with self.gpu:
            try:
                features = self.pooled(ids)
                self.sync()
            except Exception:
                self.healthy = False
                raise RuntimeError("inference failed; runtime requires restart") from None
        latency = (time.perf_counter() - started) * 1000
        decision = head.policy.decide(head.logits(features), allowed=offered)
        values = [decision["confidence"], *decision["probabilities"].values()]
        if not all(math.isfinite(v) and 0 <= v <= 1 for v in values):
            raise RuntimeError("invalid router output")
        return {
            "model": data["model"],
            "answers": {name: {"type": "choice", **decision}},
            "usage": {"input_tokens": len(ids), "cached_input_tokens": 0, "output_tokens": 0},
            "latency_ms": round(latency, 3),
        }


# --------------------------------------------------------------------------- HTTP


class App:
    """Bounded ASGI: up to MAX_ACTIVE requests render concurrently and share one GPU lock."""

    def __init__(self, engine, token=None, max_active=MAX_ACTIVE):
        self.engine = engine
        self.token_digest = hashlib.sha256(token).digest() if token is not None else None
        self.slots = threading.BoundedSemaphore(max_active)
        self.max_active = max_active
        self.active = 0
        self.counter = threading.Lock()
        self.busy_rejections = 0
        self.tasks = set()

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
        transferred = False
        try:
            data = await self._read_json(headers, receive)
            if data is not None:
                transferred = True
                await self._infer(send, data)
        except HttpError as exc:
            await respond_error(send, exc.status, exc.message)
        finally:
            if not transferred:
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
                if self.tasks:
                    await asyncio.gather(*self.tasks, return_exceptions=True)
                await send({"type": "lifespan.shutdown.complete"})
                return

    def _metrics(self):
        heads = self.engine.heads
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
        task = asyncio.create_task(asyncio.to_thread(self._work, data))
        self.tasks.add(task)
        task.add_done_callback(self._finished)
        try:
            result = await asyncio.shield(task)
        except InvalidRequest as exc:
            return await respond_error(send, 422, str(exc))
        except HeadUnavailable as exc:
            return await respond_error(send, 503, str(exc))
        except Exception:
            return await respond_error(send, 500, "inference failed")
        await respond_json(send, 200, result)

    def _work(self, data):
        try:
            return self.engine.answer(data)
        except (InvalidRequest, HeadUnavailable):
            raise
        except Exception as exc:
            log.error("inference_failed error=%s", type(exc).__name__)
            raise
        finally:
            self._release()

    def _finished(self, task):
        self.tasks.discard(task)
        if not task.cancelled():
            task.exception()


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


# Measured on an L40S, BF16, batch 1: graphs take 4.8 ms up to 128 tokens and 7.4 ms at 512,
# against about 24 ms eager; from 2,048 tokens eager is as fast (25 vs 29 ms), so longer
# prompts run eagerly.
GRAPH_BUCKETS = (128, 256, 512, 1024)


def load_backbone(repository, revision, device, dtype_name, cache, graphs=True):
    """The pinned backbone's tokenizer and decoder, returning a features function.

    On CUDA, prompts up to 1,024 tokens run as CUDA graphs captured per length bucket: the
    prompt is right-padded to its bucket, which a causal model's earlier positions never see,
    and the feature is read at the last real token. Eager PyTorch at batch 1 is launch-bound
    (about 24 ms on an L40S whatever the length up to 2,048 tokens). Longer prompts run
    eagerly. The engine's GPU lock serializes calls, as the graphs share static buffers."""
    import torch
    from huggingface_hub import snapshot_download
    from transformers import AutoConfig, AutoModel, AutoTokenizer

    path = snapshot_download(repository, revision=revision, cache_dir=cache,
                             allow_patterns=["*.json", "*.safetensors", "*.txt", "*.jinja", "merges.txt"])
    tokenizer = AutoTokenizer.from_pretrained(path)
    config = AutoConfig.from_pretrained(path)
    dtype = getattr(torch, dtype_name)
    # AutoModel loads the decoder of a causal-LM checkpoint (the recipe pools lm.model) or an
    # embedding checkpoint as is; neither keeps an LM head.
    model = AutoModel.from_pretrained(path, dtype=dtype).to(device).eval()
    hidden = int(config.get_text_config().hidden_size)
    captured = {}

    if device == "cuda" and graphs:
        with torch.inference_mode():
            for bucket in GRAPH_BUCKETS:
                static = torch.zeros((1, bucket), dtype=torch.long, device=device)
                stream = torch.cuda.Stream()
                stream.wait_stream(torch.cuda.current_stream())
                with torch.cuda.stream(stream):
                    for _ in range(3):
                        model(input_ids=static, use_cache=False)
                torch.cuda.current_stream().wait_stream(stream)
                graph = torch.cuda.CUDAGraph()
                with torch.cuda.graph(graph):
                    out = model(input_ids=static, use_cache=False).last_hidden_state
                captured[bucket] = (graph, static, out)

    @torch.inference_mode()
    def pooled(ids):
        bucket = next((b for b in GRAPH_BUCKETS if b >= len(ids)), None) if captured else None
        if bucket is None:
            tensor = torch.tensor([ids], device=device)
            state = model(input_ids=tensor, use_cache=False).last_hidden_state[0, -1]
        else:
            graph, static, out = captured[bucket]
            static.zero_()
            static[0, : len(ids)] = torch.tensor(ids, device=device)
            graph.replay()
            state = out[0, len(ids) - 1]
        return state.float().double().cpu()

    sync = torch.cuda.synchronize if device == "cuda" else (lambda: None)
    return BackboneSpec(repository, revision, hidden), tokenizer, pooled, sync


WARMUP = [{"role": "system", "content": "You route requests."}, {"role": "user", "content": "Warm up the backbone."}]


def warm(engine, tokenizer, pooled, backbone):
    """A forward pass on the warmup prompt with a built-in two-candidate head."""
    import torch

    cfg = {"template_revision": "qwen3@3", "thinking": "auto", "max_seq_len": 512}
    for _ in range(2):
        features = pooled(prompt_ids(tokenizer, cfg, WARMUP))
    if tuple(features.shape) != (backbone.hidden_size,) or not bool(torch.isfinite(features).all()):
        raise RuntimeError("backbone warmup produced invalid features")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--token-file", type=Path)
    parser.add_argument("--backbone", help="Hugging Face repository of the frozen backbone")
    parser.add_argument("--backbone-revision")
    parser.add_argument("--backbone-file", type=Path,
                        help="JSON {repository, revision}: the bundle's pinned backbone (instead of the two flags)")
    parser.add_argument("--device", default="cuda", choices=("cuda", "cpu"))
    parser.add_argument("--dtype", default="bfloat16", choices=("bfloat16", "float32"))
    parser.add_argument("--no-cuda-graphs", action="store_true", help="Run every prompt eagerly")
    parser.add_argument("--bundle-dir", type=Path)
    parser.add_argument("--local-bundles", type=Path,
                        help="Test only: read <dir>/<version UUID>/ instead of fetching grants")
    args = parser.parse_args()
    if args.backbone_file:
        pinned = json.loads(args.backbone_file.read_text())
        args.backbone, args.backbone_revision = pinned["repository"], pinned["revision"]
    if not args.backbone or not re.fullmatch(r"[0-9a-f]{40}", args.backbone_revision or ""):
        parser.error("pass --backbone and a 40-hex --backbone-revision, or --backbone-file")
    logging.basicConfig(stream=sys.stderr, level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    token = read_token(args.token_file) if args.token_file else None
    cache = os.environ.get("HF_HOME", str(Path.home() / ".cache/huggingface"))
    backbone, tokenizer, pooled, sync = load_backbone(args.backbone, args.backbone_revision, args.device, args.dtype, cache,
                                                      graphs=not args.no_cuda_graphs)
    if args.local_bundles:
        fetch = lambda workspace_id, version_id: args.local_bundles / version_id  # noqa: E731
    else:
        sys.path.insert(0, str(Path(__file__).resolve().parent / "lora"))
        hosts = frozenset(h for h in os.environ.get("LORA_DOWNLOAD_HOSTS", "").split(",") if h)
        # The host agent makes only the allocation's lora/ directory writable by the runtime user.
        bundle_dir = args.bundle_dir or Path(os.environ.get("GRADIATED_RUNTIME_DIR", ".")) / "lora" / "router-heads"
        fetch = bundle_fetcher(os.environ["GRADIATED_API_BASE_URL"], bundle_dir, hosts)
    engine = Engine(tokenizer, pooled, HeadStore(fetch, backbone), sync)
    warm(engine, tokenizer, pooled, backbone)
    import uvicorn

    uvicorn.run(App(engine, token), host=args.host, port=args.port, workers=1,
                limit_concurrency=64, timeout_keep_alive=5, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()

"""Published head bundles on one frozen serving model: fetched through the adapter grant path, verified,
kept on disk and in a byte-bounded LRU.

Runtimes that hold one frozen model and serve many small published versions on it (linden-1's
``decision_bundle`` heads; the router runtime's ``router_bundle`` heads, which still carry their own copy
of this code) use these pieces:

- :class:`HeadStore`: a version's head is loaded once per process, kept in an LRU bounded by bytes, and a
  failed load is remembered for a while so a broken version answers at once instead of being fetched again.
- :func:`bundle_fetcher`: the adapter grant path (``grants.py``, ``artifacts.py``): ask the API for a grant
  for the version, download from an allowed host, verify the archive and every file against the grad
  manifest, and keep only the extracted payload on disk (:class:`BundleCache`, least recently used out).
- :func:`local_fetcher`: ``<root>/<version UUID>/`` read as is, for development without the grant path.
- :func:`read_f32_safetensors`: a strict numpy reader for heads stored as F32 safetensors (no torch).

Errors: a loader raises ``ValueError`` (or ``KeyError``/``TypeError``) for a bundle whose content this runtime
cannot serve, which :class:`HeadUnavailable` reports with ``invalid=True`` (qualification answers
``422 invalid_adapter``: retraining is needed). Anything else is ``invalid=False`` (``503``, retried): the API, a
malformed or partial grant, the network, a truncated download (:class:`BundleUnavailable`), the disk.
"""
from __future__ import annotations

import collections
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import struct
import threading
import time

log = logging.getLogger("head_bundles")

FAILED_LOAD_TTL_SECONDS = 30  # A version that failed to load answers 503 at once for this long.
GATE_WAIT_SECONDS = 5  # Concurrent requests wait this long for another request's load of the same version.
MAX_DISK_BUNDLES = 2048
MAX_LOADS = 2  # Cold loads (fetch and parse) at once; another version's cold load answers 503 meanwhile.
LOAD_RETRY_AFTER_SECONDS = 2
VERIFIED = ".verified.json"
SHA256 = re.compile(r"[0-9a-f]{64}")
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


class HeadUnavailable(Exception):
    """The version's head could not be fetched or does not fit this runtime (503 for that version)."""

    def __init__(self, message, invalid=False, retry_after=None):
        super().__init__(message)
        self.invalid = invalid  # The bundle itself is unservable here, not just unreachable.
        self.retry_after = retry_after  # Seconds, when the runtime is only busy loading other versions.


class BundleUnavailable(Exception):
    """The bundle could not be obtained intact (grant, transport, integrity): retryable, never "invalid"."""


class _Gate:
    """A version's load lock and how many requests hold or wait on it."""

    def __init__(self):
        self.lock = threading.Lock()
        self.refs = 0


class HeadStore:
    """Heads by (workspace, version), loaded once and kept in an LRU bounded by bytes.

    ``fetch(workspace_id, version_id)`` returns what ``loader`` takes (a directory, or ``(directory,
    adapter)`` with the published adapter metadata); ``fetch.release(found)``, when present, runs after the
    loader so the directory may be pruned. ``size(head)`` is the head's bytes (default ``head.nbytes``)."""

    def __init__(self, fetch, loader, capacity_bytes, size=None, failure_ttl=FAILED_LOAD_TTL_SECONDS,
                 gate_wait=GATE_WAIT_SECONDS, clock=time.monotonic, noun="version", max_loads=MAX_LOADS):
        self.fetch, self.loader, self.capacity = fetch, loader, capacity_bytes
        # Cold loads are bounded separately from requests, so loads never take the capacity warm traffic needs.
        self.load_slots = threading.BoundedSemaphore(max_loads)
        self.failure_ttl, self.gate_wait, self.clock, self.noun = failure_ttl, gate_wait, clock, noun
        self.size = size or (lambda head: int(getattr(head, "nbytes", 0)))
        self.failed = {}  # key -> (retry after, invalid)
        self.bytes = 0
        self.heads = collections.OrderedDict()
        self.lock = threading.Lock()
        self.loading = {}
        self.loads = self.failures = self.evictions = 0

    def get(self, workspace_id, version_id, wait=True):
        """The version's head, loading it if needed. With ``wait=False`` a request never waits on another request's
        load of the same version: it gets a retryable HeadUnavailable at once, and only the request that starts a
        load waits for it."""
        key = (workspace_id, version_id)
        with self.lock:
            if key in self.heads:
                self.heads.move_to_end(key)
                return self.heads[key]
            self._raise_if_failed(key)
            if not wait and key in self.loading:
                raise HeadUnavailable(f"this {self.noun} is still loading", retry_after=LOAD_RETRY_AFTER_SECONDS)
            # A gate lives while any request holds or waits on it, so two requests for one version always share
            # it; the last one out removes it.
            gate = self.loading.setdefault(key, _Gate())
            gate.refs += 1
        try:
            if not gate.lock.acquire(timeout=self.gate_wait):
                raise HeadUnavailable(f"this {self.noun} is still loading")
        except BaseException:
            self._leave(key, gate)
            raise
        try:
            with self.lock:
                if key in self.heads:
                    self.heads.move_to_end(key)
                    return self.heads[key]
                self._raise_if_failed(key)
            if not self.load_slots.acquire(blocking=False):
                raise HeadUnavailable(f"this {self.noun} is waiting for other loads",
                                      retry_after=LOAD_RETRY_AFTER_SECONDS)
            try:
                found = self.fetch(workspace_id, version_id)
                try:
                    head = self.loader(found)
                finally:
                    release = getattr(self.fetch, "release", None)
                    if release is not None:
                        release(found)
            except Exception as exc:
                # Remembered for failure_ttl: waiters and later requests answer 503 at once instead of fetching
                # again one by one.
                invalid = (isinstance(exc, (ValueError, KeyError, TypeError))
                           and not isinstance(exc, BundleUnavailable))
                with self.lock:
                    self.failures += 1
                    self.failed[key] = (self.clock() + self.failure_ttl, invalid)
                log.warning("head_load_failed version=%s error=%s: %s", version_id, type(exc).__name__, exc)
                raise HeadUnavailable(f"this {self.noun} could not be loaded", invalid) from None
            finally:
                self.load_slots.release()
            with self.lock:
                self.loads += 1
                if key in self.heads:
                    self.bytes -= self.size(self.heads.pop(key))
                self.heads[key] = head
                self.bytes += self.size(head)
                while self.bytes > self.capacity and len(self.heads) > 1:
                    self.bytes -= self.size(self.heads.popitem(last=False)[1])
                    self.evictions += 1
                self.failed.pop(key, None)
            return head
        finally:
            gate.lock.release()
            self._leave(key, gate)

    def loaded(self, workspace_id, version_id):
        with self.lock:
            return (workspace_id, version_id) in self.heads

    def invalidate(self, workspace_id, version_id, invalid=True):
        """Drop a loaded version that failed at serving time and remember the failure for failure_ttl."""
        key = (workspace_id, version_id)
        with self.lock:
            head = self.heads.pop(key, None)
            if head is not None:
                self.bytes -= self.size(head)
            self.failures += 1
            self.failed[key] = (self.clock() + self.failure_ttl, invalid)

    def _leave(self, key, gate):
        with self.lock:
            gate.refs -= 1
            if gate.refs == 0 and self.loading.get(key) is gate:
                del self.loading[key]

    def _raise_if_failed(self, key):
        failed = self.failed.get(key)
        if failed is not None:
            if self.clock() < failed[0]:
                raise HeadUnavailable(f"this {self.noun} could not be loaded", failed[1])
            del self.failed[key]


class BundleCache:
    """Extracted bundles on disk, at most ``keep`` of them, least recently used out. A directory a load is
    still parsing is never pruned: loads ``use`` it and ``release`` it after parsing, and pruning and taking a
    directory into use share one lock."""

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
            if not (Path(directory) / VERIFIED).is_file():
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
        with self.lock:
            bundles = sorted((p for p in self.root.iterdir() if p.is_dir() and not p.name.endswith(".partial")),
                             key=lambda p: p.stat().st_mtime)
            for stale in bundles[: max(0, len(bundles) - self.keep)]:
                if stale.name not in self.in_use:
                    shutil.rmtree(stale, ignore_errors=True)


def bundle_fetcher(api_base_url, root, allowed_hosts, *, adapter_format, payload, max_bytes, deadline_seconds,
                   keep=MAX_DISK_BUNDLES, artifacts=None, grants=None):
    """Fetch a version's bundle through the adapter grant path and verify it (inference/lora).

    ``fetch(workspace_id, version_id) -> (directory, adapter)``. Only the extracted, verified ``payload``
    files stay on disk (the archive is deleted), at most ``keep`` versions, least recently used first out.
    ``artifacts`` and ``grants`` default to the lora modules of those names (tests pass fakes)."""
    if artifacts is None:
        import artifacts
    if grants is None:
        import grants

    resolve = grants.resolver(api_base_url)
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    cache = BundleCache(root, keep)

    def fetch(workspace_id, version_id):
        deadline = time.monotonic() + deadline_seconds
        if not isinstance(version_id, str) or not UUID.fullmatch(version_id):
            raise BundleUnavailable("the version id is not a UUID")
        try:
            grant = resolve(version_id, workspace_id, deadline=deadline)
            adapter = grant["version"]["adapter"]
            identity, kind, size, digest = (grant["version"]["id"], adapter.get("format"), adapter.get("size_bytes"),
                                            adapter["sha256"])
        except Exception as exc:  # The API, a malformed or partial grant: retry later.
            raise BundleUnavailable(f"no usable grant: {type(exc).__name__}: {exc}") from None
        # Both name the cache directory: validated before any path is built from them.
        if not isinstance(identity, str) or not UUID.fullmatch(identity) or identity != version_id:
            raise BundleUnavailable("the grant is for another version")
        if not isinstance(digest, str) or not SHA256.fullmatch(digest):
            raise BundleUnavailable("the grant's sha256 is not 64 lowercase hex characters")
        destination = root / artifacts.cache_key(grant["version"])
        if destination.resolve().parent != root.resolve() or destination.name != f"{identity}-{digest}":
            raise BundleUnavailable("the grant names a cache path outside the bundle directory")
        if kind != adapter_format:
            raise ValueError(f"the version is a {kind}, not a {adapter_format}")
        if type(size) is not int or not 0 < size <= max_bytes:
            raise ValueError(f"the {adapter_format} archive exceeds {max_bytes} bytes")
        verified = destination / VERIFIED
        if cache.use_existing(destination):  # Taken into use first, so pruning cannot race the check.
            try:
                record = artifacts.strict_json(verified.read_bytes())
                if record.get("sha256") == digest and all(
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
            try:
                artifacts.download(grant, archive, allowed_hosts, deadline)
                if archive.stat().st_size != size or artifacts.file_hash(archive, deadline) != digest:
                    raise BundleUnavailable("archive integrity mismatch")
            except BundleUnavailable:
                raise
            except Exception as exc:  # The network, a truncated or corrupted download, an untrusted host: retry.
                raise BundleUnavailable(f"download failed: {type(exc).__name__}: {exc}") from None
            # The archive is the published one: anything wrong inside it is the bundle's content.
            artifacts.extract(archive, staging, max_bytes, deadline=deadline, payload=payload, grad=True,
                              adapter_format=adapter_format)
            archive.unlink()
            files = {path.name: artifacts.file_hash(path, deadline) for path in staging.iterdir()}
            (staging / VERIFIED).write_text(json.dumps({"sha256": digest, "files": files}))
            staging.rename(destination)
        finally:
            shutil.rmtree(staging, ignore_errors=True)
        cache.use(destination)
        cache.prune()
        return destination, adapter

    fetch.release = lambda found: cache.release(found[0])
    fetch.cache = cache
    return fetch


def local_fetcher(root):
    """Development only: ``<root>/<version UUID>/`` as the version's bundle, with no published adapter."""
    root = Path(root)

    def fetch(workspace_id, version_id):
        if not isinstance(version_id, str) or not UUID.fullmatch(version_id):
            raise ValueError("the version id is not a UUID")
        directory = root / version_id
        if not directory.is_dir():
            raise FileNotFoundError(f"no local bundle {directory}")
        return directory, None

    return fetch


# --------------------------------------------------------------------------- safetensors


SAFETENSORS_MAX_HEADER = 16 * 1024 * 1024


def read_f32_safetensors(path, max_bytes):
    """``{name: float32 ndarray}`` from a safetensors file whose tensors are all F32, little-endian, packed
    without gaps or overlaps (as the safetensors writer lays them out). Raises ValueError otherwise.

    The arrays are read-only views of a memory map of the file (no copy of the whole file); callers that keep them
    copy what they need."""
    import mmap

    import numpy as np

    path = Path(path)
    size = path.stat().st_size
    if size > max_bytes:
        raise ValueError(f"{path.name} exceeds {max_bytes} bytes")
    if size < 8:
        raise ValueError(f"{path.name} is not a safetensors file")
    with path.open("rb") as handle:
        data = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)
    if len(data) < 8:
        raise ValueError(f"{path.name} is not a safetensors file")
    (length,) = struct.unpack("<Q", data[:8])
    if not 2 <= length <= min(SAFETENSORS_MAX_HEADER, len(data) - 8):
        raise ValueError(f"{path.name} has an invalid safetensors header")

    def unique(pairs):
        out = {}
        for key, value in pairs:
            if key in out:
                raise ValueError("duplicate safetensors header keys")
            out[key] = value
        return out

    header = json.loads(data[8:8 + length].decode("utf-8"), object_pairs_hook=unique)
    if not isinstance(header, dict):
        raise ValueError(f"{path.name} has an invalid safetensors header")
    header.pop("__metadata__", None)
    body_bytes = len(data) - 8 - length
    spans = []
    tensors = {}
    for name, info in header.items():
        if not isinstance(info, dict) or info.get("dtype") != "F32":
            raise ValueError(f"tensor {name!r} is not F32")
        shape, offsets = info.get("shape"), info.get("data_offsets")
        if (not isinstance(shape, list) or not all(type(d) is int and d >= 0 for d in shape)
                or not isinstance(offsets, list) or len(offsets) != 2
                or not all(type(o) is int for o in offsets)):
            raise ValueError(f"tensor {name!r} has an invalid shape or offsets")
        start, end = offsets
        if not 0 <= start <= end <= body_bytes or end - start != 4 * math.prod(shape):
            raise ValueError(f"tensor {name!r} does not fit its data")
        spans.append((start, end))
        tensors[name] = np.frombuffer(data, dtype="<f4", count=(end - start) // 4,
                                      offset=8 + length + start).reshape(shape)
    position = 0
    for start, end in sorted(spans):
        if start != position:
            raise ValueError(f"{path.name} has gaps or overlapping tensors")
        position = end
    if position != body_bytes:
        raise ValueError(f"{path.name} has trailing data")
    return tensors


def write_f32_safetensors(path, tensors):
    """The inverse of :func:`read_f32_safetensors` (tests and fixtures; grad writes real bundles)."""
    import numpy as np

    header, chunks, offset = {}, [], 0
    for name in sorted(tensors):
        array = np.ascontiguousarray(np.asarray(tensors[name], dtype="<f4"))
        raw = array.tobytes()
        header[name] = {"dtype": "F32", "shape": list(array.shape), "data_offsets": [offset, offset + len(raw)]}
        chunks.append(raw)
        offset += len(raw)
    encoded = json.dumps(header, separators=(",", ":")).encode()
    encoded += b" " * (-len(encoded) % 8)
    Path(path).write_bytes(struct.pack("<Q", len(encoded)) + encoded + b"".join(chunks))

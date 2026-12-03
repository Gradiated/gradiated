"""CPU tests for the router runtime: no GPU, weights or network.

Torch-dependent head loading runs only where torch is installed. Token-ID parity with the
trainer runs when ROUTER_TOKENIZER points at the fixture's tokenizer directory.
"""
import asyncio
import importlib.util
import json
import os
from pathlib import Path
import sys
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("kev_http", ROOT.parent / "kev/adapter.py")
kev_http = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = kev_http
spec.loader.exec_module(kev_http)
spec = importlib.util.spec_from_file_location("router_service", ROOT / "service.py")
service = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = service
spec.loader.exec_module(service)
spec = importlib.util.spec_from_file_location("router_vendor", ROOT / "vendor.py")
vendor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vendor)

from grad_router import RouterPolicy  # noqa: E402  (vendored; service.py put it on sys.path)

WS = "0193a1b2-0000-7000-8000-000000000001"
VERSION = "0193a1b2-0000-7000-8000-0000000000aa"
NAME = f"{WS}/{VERSION}"
BACKBONE = service.BackboneSpec("Qwen/Qwen3-Embedding-0.6B", "b" * 40, 4)
CONFIG = {
    "format": "router_bundle", "format_version": 2,
    "candidates": ["cheap", "mid", "strong"], "route_order": ["cheap", "mid"], "fallback_model": "strong",
    "policy": "threshold", "lambda": None, "threshold": 0.7, "temperature": 1.5, "pricing": None,
    "max_quality_drop": 0.02, "calibrated": True, "head_file": "router_head.safetensors",
    "adapter": {"kind": "frozen_head"}, "pooling": "last_token", "hidden_size": 4, "max_seq_len": 64,
    "chat_template_kwargs": {"add_generation_prompt": True, "enable_thinking": True},
    "truncation_side": "left", "template_revision": "qwen3@3", "thinking": "auto", "preserve_thinking": False,
    "base_model": "qwen/qwen3-embedding-0.6b", "base_model_repo": BACKBONE.repository,
    "base_model_revision": BACKBONE.revision,
}
MESSAGES = [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "I was charged twice."}]


class CharTokenizer:
    """One token per character, with offsets, like a fast tokenizer's batch call."""

    def __call__(self, texts, add_special_tokens, return_offsets_mapping):
        assert add_special_tokens is False and return_offsets_mapping is True
        return {"input_ids": [[ord(c) for c in t] for t in texts],
                "offset_mapping": [[(i, i + 1) for i in range(len(t))] for t in texts]}


class Vector(list):
    """A float64 vector standing in for torch: matmul against a list-of-rows weight."""

    def __rmatmul__(self, rows):
        return Vector(sum(a * b for a, b in zip(row, self)) for row in rows)

    def __add__(self, other):
        return Vector(a + b for a, b in zip(self, other))

    def tolist(self):
        return list(self)


def fake_head(config=CONFIG, logits=(2.0, 3.0, 0.0)):
    # weight = diag-ish rows reading the logits straight from the pooled features.
    count = len(config["candidates"])
    weight = [[1.0 if j == i else 0.0 for j in range(count)] for i in range(count)]
    return service.Head(config, RouterPolicy.from_config(config), weight, Vector([0.0] * count)), Vector(logits)


def engine(logits=(2.0, 3.0, 0.0), config=CONFIG):
    head, features = fake_head(config, logits)
    seen = []

    def pooled(ids):
        seen.append(ids)
        return features

    store = service.HeadStore(lambda ws, v: (ws, v), BACKBONE, loader=lambda found, backbone: head)
    return service.Engine(CharTokenizer(), pooled, store), seen


def request(**overrides):
    body = {"model": NAME, "state": MESSAGES,
            "questions": {"model": {"type": "choice", "criteria": {"cheap": None, "mid": None, "strong": None}}}}
    body.update(overrides)
    return body


class VendorTests(unittest.TestCase):
    def test_vendored_sources_match_the_pinned_grad_commit(self):
        manifest = vendor.verify()
        self.assertRegex(manifest["commit"], r"^[0-9a-f]{40}$")

    def test_the_vendored_policy_passes_grads_shared_fixtures(self):
        cases = json.loads((ROOT / "vendor/router_policy.json").read_text())["cases"]
        self.assertGreaterEqual(len(cases), 10)
        for case in cases:
            with self.subTest(case["name"]):
                got = RouterPolicy.from_config(case["config"]).decide(case["logits"], allowed=case.get("allowed"))
                self.assertEqual(got["choice"], case["expected"]["choice"])
                for model, p in case["expected"]["probabilities"].items():
                    self.assertAlmostEqual(got["probabilities"][model], p, delta=1e-12)


class RenderParityTests(unittest.TestCase):
    """fixtures/render_parity.json comes from the router recipe's own RouterTask._encode."""

    fixture = json.loads((ROOT / "fixtures/render_parity.json").read_text())

    def test_the_runtime_renders_the_text_the_recipe_trained_on(self):
        for case in self.fixture["cases"]:
            with self.subTest(case["messages"][-1]["content"][:30] if isinstance(case["messages"][-1]["content"], str) else "parts"):
                self.assertEqual(service.render(case["config"], case["messages"]).text, case["text"])

    def test_the_developer_role_renders_as_system_like_imported_traces(self):
        case = next(c for c in self.fixture["cases"] if c["messages"][0]["role"] == "system")
        developer = [dict(case["messages"][0], role="developer"), *case["messages"][1:]]
        self.assertEqual(service.render(case["config"], developer).text, case["text"])
        self.assertEqual(service.validate(request(state=developer))[4], developer)

    def test_trailing_assistant_turns_are_dropped_like_training(self):
        case = self.fixture["cases"][0]
        with_answer = case["messages"] + [{"role": "assistant", "content": "earlier answer"}]
        self.assertEqual(service.render(case["config"], with_answer).text, case["text"])

    @unittest.skipUnless(os.environ.get("ROUTER_TOKENIZER"), "set ROUTER_TOKENIZER to the fixture's tokenizer")
    def test_the_runtime_produces_the_token_ids_the_recipe_trained_on(self):
        from transformers import AutoTokenizer

        tokenizer = AutoTokenizer.from_pretrained(os.environ["ROUTER_TOKENIZER"])
        for case in self.fixture["cases"]:
            self.assertEqual(service.prompt_ids(tokenizer, case["config"], case["messages"]), case["ids"])

    def test_left_truncation_keeps_the_last_max_seq_len_tokens(self):
        cfg = dict(CONFIG, max_seq_len=8)
        full = service.prompt_ids(CharTokenizer(), dict(CONFIG, max_seq_len=10_000), MESSAGES)
        self.assertEqual(service.prompt_ids(CharTokenizer(), cfg, MESSAGES), full[-8:])

    def test_non_text_parts_and_assistant_only_states_are_rejected(self):
        image = [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "https://x.invalid/a.png"}}]}]
        with self.assertRaisesRegex(service.InvalidRequest, "text messages only"):
            service.render(CONFIG, image)
        with self.assertRaisesRegex(service.InvalidRequest, "non-assistant"):
            service.render(CONFIG, [{"role": "assistant", "content": "hi"}])


class ValidationTests(unittest.TestCase):
    def test_accepts_a_router_request(self):
        self.assertEqual(service.validate(request()), (WS, VERSION, "model", ["cheap", "mid", "strong"], MESSAGES))
        self.assertEqual(service.validate(request(priority=-10))[0], WS)

    def test_rejects_malformed_requests(self):
        bad = [
            request(extra=1),
            request(model="gradiated/router-heads"),
            request(model=f"{WS}/{VERSION}/x"),
            request(state="a string"),
            request(state=[]),
            request(state=[{"content": "no role"}]),
            request(priority=1),
            request(questions={}),
            request(questions={"a": {"type": "choice", "criteria": {"x": None}}, "b": {"type": "choice", "criteria": {"x": None}}}),
            request(questions={"model": {"type": "noul"}}),
            request(questions={"model": {"type": "choice", "criteria": ["cheap"]}}),
            request(questions={"model": {"type": "choice", "criteria": {}}}),
            request(questions={"model": {"type": "choice", "criteria": {"cheap": None}, "extra": 1}}),
            request(questions={"x" * 201: {"type": "choice", "criteria": {"cheap": None}}}),
            request(state=[{"role": "user", "content": float("nan")}]),
            request(state=[{"role": "user", "content": "x", "deep": json.loads("[" * 40 + "]" * 40)}]),
        ]
        for body in bad:
            with self.subTest(body=str(body)[:80]), self.assertRaises(service.InvalidRequest):
                service.validate(body)


class EngineTests(unittest.TestCase):
    def test_answers_with_the_bundles_policy(self):
        eng, seen = engine()
        out = eng.answer(request())
        want = RouterPolicy.from_config(CONFIG).decide([2.0, 3.0, 0.0])
        self.assertEqual(out["model"], NAME)
        self.assertEqual(out["answers"], {"model": {"type": "choice", **want}})
        self.assertEqual(out["answers"]["model"]["choice"], "cheap")
        self.assertEqual(out["usage"], {"input_tokens": len(seen[0]), "cached_input_tokens": 0, "output_tokens": 0})
        self.assertLessEqual(len(seen[0]), CONFIG["max_seq_len"])

    def test_probabilities_are_independent_not_a_distribution(self):
        eng, _ = engine(logits=(9.0, 9.0, 9.0))
        probabilities = eng.answer(request())["answers"]["model"]["probabilities"]
        self.assertGreater(sum(probabilities.values()), 2.5)

    def test_a_subset_restricts_the_choice_and_the_answer(self):
        eng, _ = engine(logits=(0.5, 1.0, 2.0))
        body = request(questions={"pick": {"type": "choice", "instructions": "ignored", "criteria": {"cheap": None, "mid": "desc"}}})
        answer = eng.answer(body)["answers"]["pick"]
        self.assertEqual(answer, {"type": "choice", **RouterPolicy.from_config(CONFIG).decide([0.5, 1.0, 2.0], allowed=["cheap", "mid"])})
        self.assertEqual(list(answer["probabilities"]), ["cheap", "mid"])
        self.assertEqual(answer["choice"], "mid")

    def test_unknown_candidates_name_the_trained_ones(self):
        eng, _ = engine()
        body = request(questions={"model": {"type": "choice", "criteria": {"cheap": None, "gpt-x": None}}})
        with self.assertRaisesRegex(service.InvalidRequest, "unknown candidate gpt-x: this router chooses among cheap, mid, strong"):
            eng.answer(body)

    def test_a_gpu_error_fails_health(self):
        head, _ = fake_head()
        store = service.HeadStore(lambda ws, v: None, BACKBONE, loader=lambda found, backbone: head)

        def broken(ids):
            raise RuntimeError("CUDA error")

        eng = service.Engine(CharTokenizer(), broken, store)
        with self.assertRaises(RuntimeError):
            eng.answer(request())
        self.assertFalse(eng.healthy)


class HeadStoreTests(unittest.TestCase):
    def test_caches_evicts_and_loads_each_version_once(self):
        calls = []
        store = service.HeadStore(lambda ws, v: calls.append(v) or v, BACKBONE, capacity_bytes=2,
                                  loader=lambda found, backbone: (time.sleep(0.05), found)[1], size=lambda head: 1)
        threads = [threading.Thread(target=store.get, args=(WS, "v1")) for _ in range(4)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(calls, ["v1"])
        store.get(WS, "v2")
        store.get(WS, "v3")
        self.assertEqual([k[1] for k in store.heads], ["v2", "v3"])
        self.assertEqual(store.get(WS, "v1"), "v1")
        self.assertEqual(calls, ["v1", "v2", "v3", "v1"])

    def test_a_failed_load_answers_503_at_once_until_it_expires(self):
        attempts, active, overlap, now = [], [0], [], [0.0]

        def fetch(ws, v):
            active[0] += 1
            overlap.append(active[0])
            time.sleep(0.05)
            active[0] -= 1
            attempts.append(v)
            if len(attempts) == 1:
                raise OSError("grant refused")
            return v

        store = service.HeadStore(fetch, BACKBONE, loader=lambda found, backbone: found, clock=lambda: now[0])
        outcomes = []

        def get():
            started = time.monotonic()
            try:
                store.get(WS, "v1")
                outcomes.append(("ok", time.monotonic() - started))
            except service.HeadUnavailable:
                outcomes.append(("503", time.monotonic() - started))

        threads = [threading.Thread(target=get) for _ in range(8)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        # One fetch; the seven waiters get the remembered failure instead of fetching in turn.
        self.assertEqual((attempts, max(overlap)), (["v1"], 1))
        self.assertEqual([o for o, _ in outcomes], ["503"] * 8)
        self.assertLess(max(t for _, t in outcomes), 0.5)
        with self.assertRaises(service.HeadUnavailable):
            store.get(WS, "v1")
        self.assertEqual(attempts, ["v1"])
        now[0] += service.FAILED_LOAD_TTL_SECONDS + 1
        self.assertEqual(store.get(WS, "v1"), "v1")
        self.assertEqual((store.loads, store.failures), (1, 1))

    def test_a_version_never_loads_twice_at_once_even_after_eviction(self):
        lock, active, peak = threading.Lock(), {}, {}

        def fetch(ws, v):
            with lock:
                active[v] = active.get(v, 0) + 1
                peak[v] = max(peak.get(v, 0), active[v])
            time.sleep(0.02)
            with lock:
                active[v] -= 1
            return v

        # Room for one head: each version's load evicts the other's, so waiters often find it gone.
        store = service.HeadStore(fetch, BACKBONE, loader=lambda found, backbone: found,
                                  capacity_bytes=1, size=lambda head: 1)
        threads = [threading.Thread(target=store.get, args=(WS, f"v{i % 2}")) for i in range(16)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(max(peak.values()), 1, peak)
        self.assertEqual(store.bytes, len(store.heads))
        self.assertLessEqual(store.bytes, 1)

    def test_gates_are_shared_while_used_and_removed_after(self):
        lock, active, peak = threading.Lock(), {}, {}

        def fetch(ws, v):
            with lock:
                active[v] = active.get(v, 0) + 1
                peak[v] = max(peak.get(v, 0), active[v])
            time.sleep(0.01)
            with lock:
                active[v] -= 1
            return v

        store = service.HeadStore(fetch, BACKBONE, loader=lambda found, backbone: found,
                                  capacity_bytes=1, size=lambda head: 1)
        threads = [threading.Thread(target=store.get, args=(WS, f"v{i % 3}")) for i in range(30)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(max(peak.values()), 1, peak)
        self.assertEqual(store.loading, {}, "every gate is removed once nobody holds or waits on it")

    def test_waiting_for_another_load_is_bounded(self):
        release = threading.Event()

        def fetch(ws, v):
            release.wait(5)
            return v

        store = service.HeadStore(fetch, BACKBONE, loader=lambda found, backbone: found, gate_wait=0.1)
        first = threading.Thread(target=store.get, args=(WS, "v1"))
        first.start()
        time.sleep(0.05)
        started = time.monotonic()
        with self.assertRaisesRegex(service.HeadUnavailable, "still loading"):
            store.get(WS, "v1")
        self.assertLess(time.monotonic() - started, 0.5)
        release.set()
        first.join()
        self.assertEqual(store.get(WS, "v1"), "v1")


class DiskCacheTests(unittest.TestCase):
    def dirs(self, root, names):
        for i, name in enumerate(names):
            (root / name).mkdir()
            (root / name / ".verified.json").write_text("{}")
            os.utime(root / name, (1000 + i, 1000 + i))

    def test_keeps_the_most_recently_used_bundles(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.dirs(root, ["a", "b", "c", "d"])
            (root / "e.partial").mkdir()
            os.utime(root / "a", (2000, 2000))  # "a" was used again most recently.
            service.BundleCache(root, keep=2).prune()
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["a", "d", "e.partial"])

    def test_a_bundle_being_parsed_is_never_pruned(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.dirs(root, ["old", "new"])
            cache = service.BundleCache(root, keep=1)
            self.assertTrue(cache.use_existing(root / "old"))  # A load is parsing "old" ...
            os.utime(root / "old", (1000, 1000))  # ... and it is the least recently used.
            cache.prune()
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["new", "old"])
            cache.release(root / "old")
            cache.prune()
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["new"])
            self.assertFalse(cache.use_existing(root / "old"))

    def test_the_store_releases_a_bundle_once_it_is_parsed(self):
        released = []

        def fetch(ws, v):
            return (v, {})

        fetch.release = released.append
        store = service.HeadStore(fetch, BACKBONE, loader=lambda found, backbone: found[0])
        self.assertEqual(store.get(WS, "v1"), "v1")
        self.assertEqual(released, [("v1", {})])

        def broken(found, backbone):
            raise ValueError("bad bundle")

        store = service.HeadStore(fetch, BACKBONE, loader=broken)
        with self.assertRaises(service.HeadUnavailable):
            store.get(WS, "v2")
        self.assertEqual(released[-1], ("v2", {}))


class BundleCheckTests(unittest.TestCase):
    def test_accepts_the_configured_backbone(self):
        service.check_config(CONFIG, BACKBONE)

    def test_rejects_bundles_this_runtime_cannot_serve(self):
        cases = {
            "frozen_head": {"adapter": {"kind": "lora", "rank": 8, "alpha": 8, "target_modules": ["q_proj"]}},
            "not Qwen": {"base_model_repo": "Qwen/Qwen3-0.6B"},
            "trained on": {"base_model_revision": "c" * 40},
            "hidden_size": {"hidden_size": 8},
            "max_seq_len": {"max_seq_len": 40_000},
            "renderer": {"template_revision": "unknown@1"},
            "candidates": {"candidates": ["only"]},
            "64 distinct": {"candidates": [f"m{i}" for i in range(65)]},
            "chat_template_kwargs": {"chat_template_kwargs": {"add_generation_prompt": False, "enable_thinking": True}},
        }
        for message, overrides in cases.items():
            with self.subTest(message), self.assertRaises(ValueError):
                service.check_config(dict(CONFIG, **overrides), BACKBONE)

    def test_the_bundle_must_match_the_published_version(self):
        published = {"candidates": CONFIG["candidates"], "fallback_model": CONFIG["fallback_model"]}
        service.check_published(CONFIG, published)
        service.check_published(CONFIG, None)
        for adapter in [dict(published, candidates=["cheap", "strong"]), dict(published, fallback_model="cheap")]:
            with self.assertRaisesRegex(ValueError, "published version"):
                service.check_published(CONFIG, adapter)

    def test_a_malformed_bundle_is_invalid_not_unavailable(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            for text in ["[1, 2]", '{"format": "router_bundle", "adapter": "frozen_head"}', "{not json"]:
                (directory / "router_config.json").write_text(text)
                with self.subTest(text), self.assertRaises(ValueError):
                    service.load_head(directory, BACKBONE)
            store = service.HeadStore(lambda ws, v: directory, BACKBONE)
            with self.assertRaises(service.HeadUnavailable) as caught:
                store.get(WS, VERSION)
            self.assertTrue(caught.exception.invalid)
            app = service.App(service.Engine(CharTokenizer(), lambda ids: None, service.HeadStore(lambda ws, v: directory, BACKBONE)))
            status, body = HttpTests.call(self, app, {"name": VERSION, "workspace_id": WS}, path="/internal/adapters/probe")
            self.assertEqual((status, body), (422, {"error": "invalid_adapter"}))

    @unittest.skipUnless(importlib.util.find_spec("torch") and importlib.util.find_spec("safetensors"), "needs torch")
    def test_corrupt_head_tensors_are_invalid(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "router_config.json").write_text(json.dumps(CONFIG))
            (directory / "router_head.safetensors").write_bytes(b"\x08\x00\x00\x00\x00\x00\x00\x00not-json")
            with self.assertRaisesRegex(ValueError, "malformed router bundle"):
                service.load_head(directory, BACKBONE)

    @unittest.skipUnless(importlib.util.find_spec("torch") and importlib.util.find_spec("safetensors"), "needs torch")
    def test_loads_a_head_and_refuses_a_bad_one(self):
        import tempfile

        import torch
        from safetensors.torch import save_file

        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "router_config.json").write_text(json.dumps(CONFIG))
            save_file({"weight": torch.eye(3, 4), "bias": torch.zeros(3)}, str(directory / "router_head.safetensors"))
            head = service.load_head(directory, BACKBONE)
            self.assertEqual(head.logits(torch.tensor([1.0, 2.0, 3.0, 4.0], dtype=torch.float64)), [1.0, 2.0, 3.0])
            save_file({"weight": torch.full((3, 4), float("nan")), "bias": torch.zeros(3)}, str(directory / "router_head.safetensors"))
            with self.assertRaises(ValueError):
                service.load_head(directory, BACKBONE)


class HttpTests(unittest.TestCase):
    def call(self, app, body, *, headers=None, path="/v1/systemone", method="POST"):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        sent = []

        async def receive():
            return {"type": "http.request", "body": raw, "more_body": False}

        async def send(message):
            sent.append(message)

        scope = {"type": "http", "path": path, "method": method,
                 "headers": headers if headers is not None else [(b"content-type", b"application/json"),
                                                                  (b"content-length", str(len(raw)).encode())]}
        asyncio.run(app(scope, receive, send))
        return sent[0]["status"], json.loads(sent[1]["body"]) if sent[1]["body"][:1] in (b"{", b"[") else sent[1]["body"]

    def test_answers_and_maps_errors(self):
        eng, _ = engine()
        app = service.App(eng)
        status, body = self.call(app, request())
        self.assertEqual((status, body["answers"]["model"]["choice"]), (200, "cheap"))
        status, body = self.call(app, request(questions={"model": {"type": "choice", "criteria": {"gpt-x": None}}}))
        self.assertEqual(status, 422)
        self.assertIn("unknown candidate gpt-x", body["error"]["message"])
        self.assertEqual(self.call(app, b"{not json")[0], 422)
        self.assertEqual(self.call(app, request(), headers=[])[0], 415)
        self.assertEqual(self.call(app, {}, path="/health", method="GET")[0], 200)
        self.assertEqual(self.call(app, {}, path="/v1/models", method="GET")[1], {"models": [{"id": "gradiated/router-heads"}]})
        self.assertEqual(app.active, 0)

    def test_an_unloadable_head_is_503_for_that_version(self):
        store = service.HeadStore(lambda ws, v: (_ for _ in ()).throw(OSError("no grant")), BACKBONE)
        app = service.App(service.Engine(CharTokenizer(), lambda ids: None, store))
        status, body = self.call(app, request())
        self.assertEqual((status, body["error"]["message"]), (503, "this router version could not be loaded"))

    def test_the_qualification_probe_loads_the_head_and_answers_a_canary(self):
        eng, seen = engine()
        app = service.App(eng)
        probe = {"name": VERSION, "workspace_id": WS}
        self.assertEqual(self.call(app, probe, path="/internal/adapters/probe"), (200, {"ready": True}))
        self.assertEqual(len(seen), 1)
        self.assertEqual(self.call(app, {"name": "x", "workspace_id": WS}, path="/internal/adapters/probe")[0], 422)

        def bad_bundle(found, backbone):
            raise ValueError("adapter kind is not frozen_head")

        for loader, fetch, want in [
            (bad_bundle, lambda ws, v: v, (422, {"error": "invalid_adapter"})),
            (lambda found, backbone: found, lambda ws, v: (_ for _ in ()).throw(OSError("no grant")), (503, {"error": "adapter_unavailable"})),
        ]:
            store = service.HeadStore(fetch, BACKBONE, loader=loader)
            app = service.App(service.Engine(CharTokenizer(), lambda ids: None, store))
            self.assertEqual(self.call(app, probe, path="/internal/adapters/probe"), want)

    def test_busy_slots_are_429_and_auth_is_required(self):
        eng, _ = engine()
        app = service.App(eng, token=b"t" * 16, max_active=1)
        auth = [(b"authorization", b"Bearer " + b"t" * 16), (b"content-type", b"application/json")]
        self.assertEqual(self.call(app, request())[0], 401)
        app.slots.acquire()
        self.assertEqual(self.call(app, request(), headers=auth)[0], 429)
        app.slots.release()
        self.assertEqual(self.call(app, request(), headers=auth + [(b"content-length", b"10")])[0], 200)
        self.assertIn("router_busy_rejections_total 1", self.call(app, {}, path="/metrics", method="GET", headers=auth)[1].decode())
        app.slots.acquire()
        probe = {"name": VERSION, "workspace_id": WS}
        self.assertEqual(self.call(app, probe, path="/internal/adapters/probe", headers=auth)[0], 429)
        app.slots.release()
        self.assertEqual(self.call(app, probe, path="/internal/adapters/probe", headers=auth)[0], 200)
        self.assertEqual(app.active, 0)


if __name__ == "__main__":
    unittest.main()

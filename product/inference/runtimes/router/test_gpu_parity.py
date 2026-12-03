"""GPU feature parity with grad's router encoder. Runs only with ROUTER_GPU_PARITY=1 on a CUDA host.

fixtures/feature_parity.safetensors holds the layer-L last-token features that grad's own
encoder (RouterTask's batched, right-padded forward over the cut Qwen3.5 text model) computed
on an H100 for every case in fixtures/render_parity.json (make_parity_fixture.py). This test
loads the backbone the way the runtime does and checks its features, for each prompt alone
and for all of them through the micro-batcher's passes, against the fixture. BF16 results
depend slightly on batch shape, so the check is on cosine similarity and on the logits of
random heads, not on exact equality.

    ROUTER_GPU_PARITY=1 HF_HOME=... python -m pytest test_gpu_parity.py -q
"""
import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parent
FIXTURE = ROOT / "fixtures/feature_parity.safetensors"
BACKBONE = ROOT.parents[1] / "bundles/router-heads/backbone.json"


@unittest.skipUnless(os.environ.get("ROUTER_GPU_PARITY") == "1", "set ROUTER_GPU_PARITY=1 on a CUDA host")
class FeatureParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import torch
        from safetensors.torch import load_file

        sys.path.insert(0, str(ROOT.parent / "kev"))
        spec = importlib.util.spec_from_file_location("kev_http", ROOT.parent / "kev/adapter.py")
        kev_http = importlib.util.module_from_spec(spec)
        sys.modules["kev_http"] = kev_http
        spec.loader.exec_module(kev_http)
        spec = importlib.util.spec_from_file_location("router_service", ROOT / "service.py")
        cls.service = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = cls.service
        spec.loader.exec_module(cls.service)
        pinned = json.loads((BACKBONE if BACKBONE.exists() else ROOT / "backbone.json").read_text())
        cache = os.environ.get("HF_HOME", str(Path.home() / ".cache/huggingface"))
        cls.spec, cls.tokenizer, cls.forward = cls.service.load_backbone(
            pinned["repository"], pinned["revision"], pinned["layer"], "cuda", "bfloat16", cache)
        cls.cases = json.loads((ROOT / "fixtures/render_parity.json").read_text())["cases"]
        cls.expected = load_file(str(FIXTURE))["features"].double()
        cls.torch = torch

    def check(self, got, label):
        torch = self.torch
        got = torch.stack(list(got)).double()
        self.assertEqual(tuple(got.shape), tuple(self.expected.shape))
        cosine = torch.nn.functional.cosine_similarity(got, self.expected, dim=1)
        self.assertGreater(float(cosine.min()), 0.999, f"{label}: cosine {cosine.tolist()}")
        # What a head sees: logits of random unit heads on raw features, relative to their spread.
        heads = torch.randn(64, got.shape[1], generator=torch.Generator().manual_seed(0), dtype=torch.float64)
        heads /= heads.norm(dim=1, keepdim=True)
        want, have = self.expected @ heads.T, got @ heads.T
        relative = ((have - want).abs().max(dim=0).values / want.std(dim=0)).max()
        self.assertLess(float(relative), 0.05, f"{label}: logit error {float(relative):.4f} of the spread")

    def test_token_ids_match_the_recipe(self):
        for case in self.cases:
            self.assertEqual(self.service.prompt_ids(self.tokenizer, case["config"], case["messages"]), case["ids"])

    def test_each_prompt_alone(self):
        rows = [self.forward([case["ids"]], self.service.padded_width(len(case["ids"])))[0] for case in self.cases]
        self.check(rows, "alone")

    def test_all_prompts_through_the_batcher(self):
        batcher = self.service.Batcher(self.forward, max_batch=64, max_batch_tokens=self.service.MAX_BATCH_TOKENS)
        futures = [batcher.submit(f"tenant-{i % 3}", case["ids"]) for i, case in enumerate(self.cases)]
        while batcher.queued:
            self.assertTrue(batcher.run_batch(batcher.take()))
        self.check([f.result(0) for f in futures], "batched")


if __name__ == "__main__":
    unittest.main()

import argparse
import ast
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import config
import engine

LORA = {'LORA_ENABLED': 'true', 'LORA_GPU_SLOTS': '8', 'LORA_CPU_SLOTS': '32',
        'LORA_MAX_RANK': '32', 'LORA_DISK_CACHE_BYTES': '1073741824',
        'LORA_DOWNLOAD_HOSTS': 'artifacts.s3.amazonaws.com'}


class Configuration(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.bundle('qwen35-4b-sglang')
        self.environment = {'GRADIATED_RUNTIME_ROOT': self.directory.name, 'RUNTIME_PORT': '18080',
                            'WARMUP_PORT': '18083', 'TENSOR_PARALLEL_SIZE': '1',
                            'NVIDIA_VISIBLE_DEVICES': 'GPU-a'}

    def bundle(self, name):
        (self.root / 'qwen35-bundle').write_text(name + '\n')

    def test_qualification_identity_ignores_placement_but_tracks_runtime_settings(self):
        settings = config.settings(self.environment)
        self.assertIsNone(config.qualification_identity(settings, self.root))
        (self.root / '.bundle-sha256').write_text('a' * 64)
        identity = config.qualification_identity(settings, self.root)
        moved = {**settings, 'root': Path('/another/bundle'), 'front': 28080,
                 'warmup': 28083, 'backend': 28084, 'metrics': 28085}
        self.assertEqual(config.qualification_identity(moved, self.root), identity)
        self.assertNotEqual(config.qualification_identity({**settings, 'lora': True}, self.root), identity)

    def test_each_bundle_serves_only_its_own_model(self):
        self.assertEqual(len({bundle['model'] for bundle in config.MODELS.values()}), 5)
        for name, bundle in config.MODELS.items():
            with self.subTest(name=name):
                self.bundle(name)
                settings, backend, _ = config.commands({**self.environment, 'MODEL_ID': bundle['model']})
                for flag, value in [('--model-path', bundle['model']), ('--revision', bundle['revision']),
                                    ('--served-model-name', bundle['model'])]:
                    self.assertEqual(backend[backend.index(flag) + 1], value)
                self.assertEqual(settings['budget_gib'], bundle['budget_gib'])
                with self.assertRaises(ValueError):
                    config.commands({**self.environment, 'MODEL_ID': 'Qwen/Qwen3-8B'})
        self.bundle('qwen3-8b-sglang')
        with self.assertRaises(ValueError):
            config.settings(self.environment)

    def test_the_four_small_models_fit_one_h200_with_their_headroom(self):
        small = [bundle['budget_gib'] for bundle in config.MODELS.values() if bundle['shared_gpu']]
        self.assertEqual(len(small), 4)
        self.assertLess(sum(small) + engine.HEADROOM_GIB * len(small), 140)

    def test_tp1_with_qwen35_parsers_text_only_and_bounded_front(self):
        _, backend, router = config.commands(self.environment)
        for flag, value in [('--tp-size', '1'), ('--context-length', '32768'), ('--reasoning-parser', 'qwen3'),
                            ('--tool-call-parser', 'qwen3_coder'), ('--port', '18084'),
                            ('--mamba-radix-cache-strategy', 'extra_buffer'),
                            ('--limit-mm-data-per-request', '{"image": 0, "video": 0, "audio": 0}'),
                            ('--max-running-requests', '32'), ('--cuda-graph-max-bs-decode', '32')]:
            self.assertEqual(backend[backend.index(flag) + 1], value)
        self.assertNotIn('--enable-lora', backend)
        self.assertNotIn('--trust-remote-code', backend)
        # The engine launcher computes it from the GPU's free memory.
        self.assertNotIn('--mem-fraction-static', backend)
        for flag, value in [('--max-concurrent-requests', '32'), ('--queue-size', '2'),
                            ('--worker-urls', 'http://127.0.0.1:18084'), ('--prometheus-port', '18085')]:
            self.assertEqual(router[router.index(flag) + 1], value)

    def test_the_models_that_think_only_when_asked_say_so_to_the_parser(self):
        for name, thinks in [('qwen35-08b-sglang', False), ('qwen35-2b-sglang', False), ('qwen35-4b-sglang', True),
                             ('qwen35-9b-sglang', True), ('qwen38-27b-sglang', True)]:
            with self.subTest(name=name):
                self.bundle(name)
                _, backend, _ = config.commands(self.environment)
                self.assertEqual('--default-chat-template-kwargs' in backend, not thinks)
                if not thinks:
                    self.assertEqual(backend[backend.index('--default-chat-template-kwargs') + 1],
                                     '{"enable_thinking": false}')

    def test_warmup_prompts_fit_the_context(self):
        # Two tokens a word, the chat template and 128 output tokens.
        self.assertLess(2 * max(config.WARMUP_SHAPES) + 256, config.CONTEXT_TOKENS)

    def test_adapters_add_native_lora_flags_for_every_grad_target(self):
        settings, backend, _ = config.commands({**self.environment, **LORA, 'MODEL_ID': 'Qwen/Qwen3.5-4B'})
        self.assertTrue(settings['lora'])
        for flag, value in [('--max-lora-rank', '32'), ('--max-loras-per-batch', '8'), ('--max-loaded-loras', '32')]:
            self.assertEqual(backend[backend.index(flag) + 1], value)
        self.assertEqual(backend[backend.index('--lora-target-modules') + 1:], config.LORA_TARGETS)

    def test_wrong_tp_devices_ports_or_queue_contract_fail(self):
        for delta in [{'TENSOR_PARALLEL_SIZE': '2'}, {'NVIDIA_VISIBLE_DEVICES': 'GPU-a,GPU-b'},
                      {'NVIDIA_VISIBLE_DEVICES': '0'}, {'WARMUP_PORT': '18082'}, {'WARMUP_PORT': '18084'},
                      {'MAX_QUEUED_REQUESTS': '4'}, {'LORA_ENABLED': 'yes'}]:
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                config.commands({**self.environment, **delta})

    def test_only_an_h200_is_accepted(self):
        for names, accepted in [(['NVIDIA H200'], True), (['NVIDIA H200 NVL'], True), (['NVIDIA GH200 480GB'], False),
                                (['NVIDIA B300 SXM6 AC'], False), (['NVIDIA H200'] * 2, False), ([], False)]:
            with self.subTest(names=names), patch.object(config, 'gpu_names', return_value=names):
                if accepted:
                    config.validate_hardware(self.environment)
                else:
                    with self.assertRaises(ValueError):
                        config.validate_hardware(self.environment)

    def test_build_verifier_preserves_the_model_path(self):
        lora = {**self.environment, **LORA, 'MODEL_ID': 'Qwen/Qwen3.5-4B'}
        namespace = {'backend': config.commands(self.environment)[1],
                     'adapted_backend': config.commands(lora)[1]}
        # Exercise the verifier's CLI extraction without loading its CUDA dependencies.
        tree = ast.parse((HERE / 'verify-build.py').read_text())
        calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call)
                 and isinstance(node.func, ast.Attribute) and node.func.attr == 'parse_args']
        self.assertEqual(len(calls), 2)
        parser = argparse.ArgumentParser()
        parser.add_argument('--model-path', required=True)
        for call in calls:
            arguments = eval(compile(ast.Expression(call.args[0]), 'build-verifier-arguments', 'eval'), namespace)
            parsed, _ = parser.parse_known_args(arguments)
            self.assertEqual(parsed.model_path, 'Qwen/Qwen3.5-4B')


if __name__ == '__main__':
    unittest.main()

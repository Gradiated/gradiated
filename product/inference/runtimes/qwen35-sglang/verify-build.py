import argparse
import compileall
import hashlib
import importlib
import importlib.metadata
import inspect
import json
import os
from pathlib import Path
import sys

from config import CONTEXT_TOKENS, LORA_TARGETS, SGLANG_SOURCE, bundled_model, commands


def verify(root):
    if os.environ.get('CUDA_VISIBLE_DEVICES') != '' or os.environ.get('NVIDIA_VISIBLE_DEVICES') != '':
        raise RuntimeError('Build verification requires hidden GPUs')
    import torch
    if torch.cuda.is_available() or torch.cuda.device_count():
        raise RuntimeError('Build verification must not construct GPU state')
    for name in ['launch', 'service', 'engine']:
        module = importlib.import_module(name)
        if Path(module.__file__).resolve().parent != root / 'qwen35-sglang':
            raise RuntimeError('Packaged launcher import resolved outside the runtime: ' + name)
    expected = {'torch': '2.14.1', 'transformers': '5.19.0', 'flashinfer-python': '0.7.2',
                'flashinfer-jit-cache-sm90a': '0.7.2+cu130', 'ninja': '1.13.2', 'nvidia-cuda-nvcc': '13.0.88',
                'sglang': '0.0.0.dev0+gf171859219b54', 'smg': '1.13.0'}
    for name, version in expected.items():
        if importlib.metadata.version(name) != version:
            raise RuntimeError('Qualified dependency changed: ' + name)
    import sglang
    from sglang.srt.server_args import ServerArgs
    from sglang.srt.function_call.function_call_parser import FunctionCallParser
    from sglang.srt.parser.reasoning_parser import ReasoningParser
    from smg.launch_router import Router, parse_router_args
    if Router is None:
        raise RuntimeError('Compiled official SMG extension unavailable')
    if 'qwen3_coder' not in FunctionCallParser.ToolCallParserEnum or 'qwen3' not in ReasoningParser.DetectorMap:
        raise RuntimeError('Qwen3.5 reasoning or tool-call parser unavailable')
    site = Path(sglang.__file__).parent.parent
    manifest = json.loads((root / 'patches.json').read_text())
    if manifest['upstream_sha'] != SGLANG_SOURCE:
        raise RuntimeError('Qualified source pin changed')
    # A path may carry stacked overlays; the installed file must match the last one.
    final = {item['path']: item['overlay_sha256'] for item in manifest['files']}
    del final['sglang/srt/mem_cache/kv_cache_configurator.py']  # gpu-budget.patch stacks on it.
    for path, digest in final.items():
        if hashlib.sha256((site / path).read_bytes()).hexdigest() != digest:
            raise RuntimeError('Qualified source overlay changed: ' + path)
    from sglang.srt.mem_cache.kv_cache_configurator import KVCacheConfigurator
    from sglang.srt.models.qwen3_5 import Qwen3_5ForConditionalGeneration
    assert 'parameters unloaded' in inspect.getsource(Qwen3_5ForConditionalGeneration.load_weights)
    assert 'GRADIATED_GPU_BUDGET_GIB' in inspect.getsource(KVCacheConfigurator._profile_available_bytes)
    bundled = bundled_model(root)
    env = {'GRADIATED_RUNTIME_ROOT': str(root), 'RUNTIME_PORT': '28080', 'WARMUP_PORT': '28083',
           'NVIDIA_VISIBLE_DEVICES': 'GPU-cpu-check-0'}
    parser = argparse.ArgumentParser()
    ServerArgs.add_cli_args(parser)
    _, backend, router = commands(env)
    native = parser.parse_args([*backend[2:], '--mem-fraction-static', '0.5'])
    assert native.tp_size == 1 and native.model_path == bundled['model'] and native.revision == bundled['revision']
    assert native.max_running_requests == native.cuda_graph_max_bs_decode
    assert native.context_length == CONTEXT_TOKENS and native.mamba_radix_cache_strategy == 'extra_buffer'
    assert native.reasoning_parser == 'qwen3' and native.tool_call_parser == 'qwen3_coder'
    assert native.limit_mm_data_per_request == {'image': 0, 'video': 0, 'audio': 0}
    assert native.default_chat_template_kwargs == (None if bundled['thinks'] else {'enable_thinking': False})
    front = parse_router_args(router[3:])
    assert front.max_concurrent_requests == native.max_running_requests and front.disable_retries
    lora = {**env, 'LORA_ENABLED': 'true', 'MODEL_ID': bundled['model'],
            'LORA_GPU_SLOTS': '8', 'LORA_CPU_SLOTS': '32', 'LORA_MAX_RANK': '32',
            'LORA_DISK_CACHE_BYTES': '1073741824', 'LORA_DOWNLOAD_HOSTS': 'artifacts.s3.amazonaws.com'}
    _, adapted_backend, _ = commands(lora)
    adapted = parser.parse_args(adapted_backend[2:])
    assert adapted.enable_lora and adapted.max_loras_per_batch == 8 and adapted.max_loaded_loras == 32
    assert adapted.max_lora_rank == 32 and list(adapted.lora_target_modules) == LORA_TARGETS
    assert compileall.compile_dir(site / 'sglang', quiet=1)
    assert compileall.compile_dir(root / 'qwen35-sglang', quiet=1)
    print(json.dumps({'cpu_artifact_verified': True, 'source': SGLANG_SOURCE, 'model': bundled['model'],
                      'revision': bundled['revision'], 'versions': expected,
                      'qualification_required': 'Packaged runtime GPU, gateway, LoRA and capacity checks'}))


if __name__ == '__main__':
    verify(Path(sys.argv[1]))

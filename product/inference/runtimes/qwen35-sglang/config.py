from pathlib import Path
import re
import subprocess
import sys

SGLANG_SOURCE = 'f171859219b54e1dad45dda60028034490836974'
TENSOR_PARALLEL_SIZE = 1
# Each bundle serves one of these, named by its qwen35-bundle file: a host picks a runtime by image digest, so the
# digest must decide the model. The IDs and revisions are the ones grad trains on (MODEL_CATALOG). budget_gib is the
# share of an H200 the model's weights and caches may hold; the four small models together fit one. thinks is whether the
# chat template reasons unless a request turns it off.
MODELS = {
    'qwen35-08b-sglang': {'model': 'Qwen/Qwen3.5-0.8B', 'revision': '2fc06364715b967f1860aea9cf38778875588b17',
                          'budget_gib': 12, 'shared_gpu': True, 'thinks': False},
    'qwen35-2b-sglang': {'model': 'Qwen/Qwen3.5-2B', 'revision': '15852e8c16360a2fea060d615a32b45270f8a8fc',
                         'budget_gib': 16, 'shared_gpu': True, 'thinks': False},
    'qwen35-4b-sglang': {'model': 'Qwen/Qwen3.5-4B', 'revision': '851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a',
                         'budget_gib': 26, 'shared_gpu': True, 'thinks': True},
    'qwen35-9b-sglang': {'model': 'Qwen/Qwen3.5-9B', 'revision': 'c202236235762e1c871ad0ccb60c8ee5ba337b9a',
                         'budget_gib': 46, 'shared_gpu': True, 'thinks': True},
    'qwen38-27b-sglang': {'model': 'Qwen/Qwen3.8-27B', 'revision': '37561816e66b5b9153b1b64c10968c18c1e6f4a0',
                          'budget_gib': 118, 'shared_gpu': False, 'thinks': True},
}
CONTEXT_TOKENS = 32768
ACTIVE_REQUESTS = 32
QUEUED_REQUESTS = 2
QUEUE_TIMEOUT_SECONDS = 10
PREFILL_TOKENS = 8192
# "warmup " is two Qwen tokens, so the shared supervisor's 16384-word probe would not fit the context.
WARMUP_SHAPES = [32, 576, 2048, 6033, 8192, 14336]
BUNDLE_ROOT = Path(__file__).resolve().parents[1]
# grad's LoRA targets. Qwen3.5's linear-attention layers have no q/k/v/o projections, so those adapt only the others.
LORA_TARGETS = ['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj']


def cache_root(environment):
    base = Path(environment.get('XDG_CACHE_HOME') or str(Path(environment.get('HOME', '/home/runtime')) / '.cache'))
    return base / Path(__file__).resolve().parent.name


def qualification_identity(config, bundle_root=BUNDLE_ROOT):
    """What a recorded qualification must match beyond the GPUs, or None outside a verified bundle."""
    try:
        digest = (bundle_root / '.bundle-sha256').read_text().strip()
    except OSError:
        return None
    if not re.fullmatch(r'[0-9a-f]{64}', digest):
        return None
    placement = {'root', 'front', 'warmup', 'backend', 'metrics'}
    return {'bundle': digest, 'config': {key: value for key, value in config.items() if key not in placement}}


def backend_environment(environment, config):
    return dict(environment)


def bundled_model(root):
    name = (root / 'qwen35-bundle').read_text().strip()
    if name not in MODELS:
        raise ValueError('Unknown Qwen3.5 SGLang bundle')
    return MODELS[name]


def settings(environment):
    root = Path(environment['GRADIATED_RUNTIME_ROOT'])
    if not root.is_absolute():
        raise ValueError('Runtime root must be absolute')
    bundled = bundled_model(root)
    if environment.get('MODEL_ID', bundled['model']) != bundled['model']:
        raise ValueError('This runtime serves only ' + bundled['model'])
    lora = environment.get('LORA_ENABLED', 'false')
    if lora not in {'true', 'false'}:
        raise ValueError('LORA_ENABLED must be true or false')
    if environment.get('TENSOR_PARALLEL_SIZE', str(TENSOR_PARALLEL_SIZE)) != str(TENSOR_PARALLEL_SIZE):
        raise ValueError('Qwen3.5 SGLang requires TP1')
    if environment.get('MAX_QUEUED_REQUESTS') or environment.get('MAX_QUEUED_TOKENS'):
        raise ValueError('vLLM queue environment variables are not the SMG admission contract')
    devices = environment['NVIDIA_VISIBLE_DEVICES'].split(',')
    if len(devices) != TENSOR_PARALLEL_SIZE or any(not d.startswith('GPU-') for d in devices):
        raise ValueError('Qwen3.5 SGLang requires exactly one assigned GPU UUID')
    front = int(environment['RUNTIME_PORT'])
    warmup = int(environment['WARMUP_PORT'])
    backend, metrics = front + 4, front + 5
    if not all(1024 <= p <= 65535 for p in [front, warmup, backend, metrics]):
        raise ValueError('Runtime ports are out of range')
    if len({front, warmup, backend, metrics}) != 4 or warmup in [front + 1, front + 2]:
        raise ValueError('Runtime ports overlap reserved host services')
    return {'root': root, 'front': front, 'warmup': warmup, 'backend': backend, 'metrics': metrics, **bundled,
            'model_id': bundled['model'], 'served_model_name': bundled['model'], 'lora': lora == 'true',
            'active_requests': ACTIVE_REQUESTS, 'prefill_tokens': PREFILL_TOKENS, 'warmup_shapes': WARMUP_SHAPES,
            'tp': TENSOR_PARALLEL_SIZE}


def detect_profile(environment):
    return environment


def gpu_names(environment):
    return subprocess.run(['nvidia-smi', '--id=' + environment['NVIDIA_VISIBLE_DEVICES'],
                           '--query-gpu=name', '--format=csv,noheader'],
                          capture_output=True, text=True, check=True, timeout=30).stdout.splitlines()


def validate_hardware(environment):
    names = gpu_names(environment)
    # The memory budgets and prebuilt FlashInfer kernels are an H200's.
    if len(names) != TENSOR_PARALLEL_SIZE or any(not re.search(r'\bH200\b', name) for name in names):
        raise ValueError('Qwen3.5 SGLang requires one H200')


def lora_arguments(environment):
    for candidate in [Path(__file__).resolve().parents[1] / 'lora', Path(__file__).resolve().parents[2] / 'lora']:
        if (candidate / 'adapter_service.py').is_file() and str(candidate) not in sys.path:
            sys.path.insert(0, str(candidate))
    from adapter_service import engine_arguments, engine_settings
    return engine_arguments(engine_settings(environment, '', TENSOR_PARALLEL_SIZE, {}), LORA_TARGETS)


def commands(environment):
    config = settings(environment)
    python = str(config['root'] / 'python/bin/python3')
    active = str(config['active_requests'])
    backend = [python, str(Path(__file__).resolve().parent / 'engine.py'),
               '--model-path', config['model'], '--revision', config['revision'],
               '--served-model-name', config['model'], '--tp-size', str(TENSOR_PARALLEL_SIZE),
               '--context-length', str(CONTEXT_TOKENS),
               '--max-running-requests', active, '--cuda-graph-max-bs-decode', active,
               '--chunked-prefill-size', str(PREFILL_TOKENS), '--max-prefill-tokens', str(PREFILL_TOKENS),
               '--mamba-radix-cache-strategy', 'extra_buffer',
               # Text only: an image or video URL would make the GPU host fetch it.
               '--limit-mm-data-per-request', '{"image": 0, "video": 0, "audio": 0}',
               # SGLang's own warmup sends an image. The warmup supervisor sends real prompts before admission.
               '--skip-server-warmup',
               '--reasoning-parser', 'qwen3', '--tool-call-parser', 'qwen3_coder',
               '--enable-metrics', '--enable-cache-report', '--random-seed', '42',
               '--host', '127.0.0.1', '--port', str(config['backend']), '--watchdog-timeout', '3600']
    if not config['thinks']:
        # SGLang cannot tell from the 0.8B and 2B templates, and would return the whole answer as reasoning.
        backend += ['--default-chat-template-kwargs', '{"enable_thinking": false}']
    if config['lora']:
        backend += lora_arguments(environment)
    router = [python, '-m', 'smg.launch_router', '--worker-urls',
              f"http://127.0.0.1:{config['backend']}", '--policy', 'round_robin',
              '--host', '127.0.0.1', '--port', str(config['front']),
              '--prometheus-host', '127.0.0.1', '--prometheus-port', str(config['metrics']),
              '--max-concurrent-requests', active, '--queue-size', str(QUEUED_REQUESTS),
              '--queue-timeout-secs', str(QUEUE_TIMEOUT_SECONDS),
              '--rate-limit-tokens-per-second', '0', '--request-timeout-secs', '900',
              '--worker-startup-timeout-secs', '1200', '--disable-retries']
    return config, backend, router

"""Start SGLang inside its model's share of the GPU, one model at a time per GPU.

SGLang's --mem-fraction-static is a share of the memory free when it starts, so it is computed here from the model's
budget. Models that share a GPU would change each other's free memory while loading, so each holds a host-wide lock
from measuring the GPU until its engine answers /health, when its caches are allocated. The bundle's gpu-budget.patch
also keeps SGLang inside GRADIATED_GPU_BUDGET_GIB if another model exits, and so frees memory, in between.
"""
import fcntl
import math
import os
import runpy
import subprocess
import sys
import threading
import time
import urllib.request

import config

# What each measured model used beyond its budget: compiled graphs, activations and the CUDA context.
HEADROOM_GIB = 4


def lock_gpu(environment, device):
    """The host-wide startup lock of one GPU, waiting for a model that is still starting on it."""
    directory = config.cache_root(environment).parent / 'gradiated/gpu-startup-locks'
    directory.mkdir(parents=True, exist_ok=True)
    lock = (directory / device).open('a')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print(f'Waiting for another model to finish starting on {device}', flush=True)
        fcntl.flock(lock, fcntl.LOCK_EX)
    return lock


def free_mib(device):
    return int(subprocess.run(['nvidia-smi', '--id=' + device, '--query-gpu=memory.free',
                               '--format=csv,noheader,nounits'],
                              capture_output=True, text=True, check=True, timeout=30).stdout)


def settled_free_mib(device, read=free_mib, wait=3, attempts=20):
    """The GPU's free memory once it stops changing: a model that just exited is still giving its memory back."""
    free = read(device)
    for _ in range(attempts):
        time.sleep(wait)
        previous, free = free, read(device)
        if free == previous:
            break
    return free


def memory_fraction(budget_gib, free):
    needed = (budget_gib + HEADROOM_GIB) * 1024
    if free < needed:
        raise SystemExit(f'The model needs {needed} MiB of GPU memory, but only {free} MiB are free')
    return math.floor(budget_gib * 1024 / free * 10000) / 10000


def release_when_healthy(lock, port):
    while True:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=2) as response:
                if response.status == 200:
                    lock.close()
                    return
        except OSError:
            pass
        time.sleep(1)


def main(environment=os.environ):
    from huggingface_hub import snapshot_download

    settings = config.settings(environment)
    # Downloading before the lock lets the other models on this GPU start meanwhile.
    snapshot_download(settings['model'], revision=settings['revision'],
                      allow_patterns=['*.json', '*.safetensors', '*.txt', '*.jinja'])
    device = environment['NVIDIA_VISIBLE_DEVICES']
    lock = lock_gpu(environment, device)
    fraction = memory_fraction(settings['budget_gib'], settled_free_mib(device))
    threading.Thread(target=release_when_healthy, args=(lock, settings['backend']), daemon=True).start()
    environment['GRADIATED_GPU_BUDGET_GIB'] = str(settings['budget_gib'])
    sys.argv += ['--mem-fraction-static', str(fraction)]
    if settings['shared_gpu']:
        # The energy estimate divides the whole GPU's power among one engine's requests.
        runpy.run_module('sglang.launch_server', run_name='__main__')
    else:
        energy = settings['root'] / 'energy'
        sys.path.insert(0, str(energy))
        runpy.run_path(str(energy / 'launch.py'), run_name='__main__')


if __name__ == '__main__':
    main()

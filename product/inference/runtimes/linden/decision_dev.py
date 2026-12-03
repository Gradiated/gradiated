"""Development harness for published decision versions on the linden-1 runtime (GPU box; not shipped in the bundle).

    stage         assemble a runnable runtime directory (the bundle's layout) and, with --venv, its Python environment
                  from the bundle's hashed requirements
    synth-bundle  write a decision_bundle v3 directory for --local-bundles: "identity" heads (alpha 1, zero residual,
                  linden-1's own temperatures) answer exactly as linden-1 does; "random" heads make the hidden state
                  matter
    ask           send one SystemOne request and print the answer and latency
    compare       send the same requests to linden-1 and to a version: with an identity bundle the answers must agree
                  (to --tolerance), and the latency difference is the decision path's overhead
    hidden        render questions with linden-1's prompt and dump SGLang's last hidden states and label log
                  probabilities (.npz) from a bare SGLang server, for comparison with grad's BF16 feature extraction

Everything but stage --venv and hidden runs with the standard library and numpy.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys
import time
import urllib.request
import uuid

HERE = Path(__file__).resolve().parent
INFERENCE = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(INFERENCE / 'lora'))

SERVICE_TEXT = (HERE / 'service.py').read_text()
REVISION = re.search(r"^REVISION = '([0-9a-f]{40})'", SERVICE_TEXT, re.M).group(1)
HIDDEN_SIZE = int(re.search(r'^SERVING_HIDDEN_SIZE = (\d+)', SERVICE_TEXT, re.M).group(1))
SCORE_TEMPERATURE = 0.6944
QUESTIONS = {
    'desk': {'type': 'choice', 'instructions': 'Which desk should handle this ticket?',
             'criteria': {'billing': 'Charges, refunds and invoices', 'shipping': 'Where a parcel is',
                          'returns': 'Sending an item back'}},
    'late': {'type': 'noul', 'instructions': 'Is the customer reporting a late delivery?',
             'criteria': {'true': 'The parcel is late', 'false': 'Nothing is late'}},
    'urgency': {'type': 'score', 'instructions': 'How urgent is this ticket?',
                'criteria': ['routine', 'soon', 'urgent', 'critical']},
}
STATES = [
    'My parcel was due on Monday and it is now Thursday. Where is it?',
    {'messages': [{'role': 'user', 'content': 'I was charged twice for order 1182.'},
                  {'role': 'assistant', 'content': 'Sorry about that. Can you share the invoice number?'},
                  {'role': 'user', 'content': 'INV-2211. Also the box arrived damaged and I want to send it back.'}]},
    {'ticket': 'Shipment delayed at the depot. ' * 400, 'customer': {'tier': 'gold', 'orders': 41}},
]


def stage(args):
    out = args.out.resolve()
    (out / 'lora').mkdir(parents=True, exist_ok=True)
    for name in ('service.py', 'prompt.py', 'decision.py'):
        shutil.copy2(HERE / name, out / name)
    shutil.copy2(HERE.parent / 'kev/adapter.py', out / 'kev_http.py')
    for name in ('artifacts.py', 'grants.py', 'head_bundles.py'):
        shutil.copy2(INFERENCE / 'lora' / name, out / 'lora' / name)
    python = 'python3'
    if args.venv:
        venv = args.venv.resolve()
        requirements = INFERENCE / 'bundles/linden-1-sglang'
        subprocess.run(['uv', 'venv', '--python', '3.12', str(venv)], check=True)
        for file in ('requirements.txt', 'jit-cache-requirements.txt'):
            subprocess.run(['uv', 'pip', 'install', '--python', str(venv / 'bin/python'), '--no-deps',
                            '--require-hashes', '-r', str(requirements / file)], check=True)
        cu13 = next((venv / 'lib').glob('python3.12/site-packages/nvidia/cu13'))
        for link, target in (('lib64', 'lib'), ('lib/libcudart.so', 'libcudart.so.13'),
                             ('lib/libnvrtc.so', 'libnvrtc.so.13')):
            path = cu13 / link
            if not path.exists():
                path.symlink_to(target)
        python = str(venv / 'bin/python')
    run = out / 'run.sh'
    # The bundle entrypoint's environment, for a staged directory and a venv.
    run.write_text(f"""#!/usr/bin/env bash
# Usage: ./run.sh --port 8020 [--checkpoint DIR] [--local-bundles DIR]  (any service.py arguments)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
python="${{PYTHON:-{python}}}"
site="$("$python" -c 'import site; print(site.getsitepackages()[0])')"
export CUDA_HOME="$site/nvidia/cu13" CUDA_PATH="$site/nvidia/cu13"
export PATH="$(dirname "$python"):$CUDA_HOME/bin:$PATH"
export LD_LIBRARY_PATH="$CUDA_HOME/lib${{LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}}"
export CPATH="$("$python" -c 'import sysconfig; print(sysconfig.get_paths()["include"])')${{CPATH:+:$CPATH}}"
export SGLANG_ENABLE_HEALTH_ENDPOINT_GENERATION=0 TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=8
export LINDEN_QUANTIZATION="${{LINDEN_QUANTIZATION:-none}}"
exec "$python" "$here/service.py" "$@"
""")
    run.chmod(0o755)
    print(f'staged {out}; start it with {run} --port 8020 --local-bundles <dir>')


def synth_bundle(args):
    import numpy as np

    import decision
    import head_bundles

    version = args.version or str(uuid.uuid4())
    directory = args.out / version
    directory.mkdir(parents=True, exist_ok=True)
    questions = json.loads(args.questions.read_text()) if args.questions else QUESTIONS
    rng = np.random.default_rng(args.seed)
    width = 256
    config_questions, heads, tensors = {}, {}, {}
    for name, question in questions.items():
        kind = question['type']
        options = (list(question['criteria']) if kind == 'choice' else ['true', 'false'] if kind == 'noul'
                   else [str(i) for i in range(len(question['criteria']))])
        k = 1 if kind == 'noul' else len(options)
        identity = args.mode == 'identity'
        tensors.update({
            f'{name}.alpha': np.ones(1) if identity else np.full(1, 0.5),
            f'{name}.norm.weight': np.ones(HIDDEN_SIZE), f'{name}.norm.bias': np.zeros(HIDDEN_SIZE),
            f'{name}.fc1.weight': rng.normal(0, HIDDEN_SIZE ** -0.5, (width, HIDDEN_SIZE)),
            f'{name}.fc1.bias': np.zeros(width),
            f'{name}.fc2.weight': np.zeros((k, width)) if identity else rng.normal(0, 2 * width ** -0.5, (k, width)),
            f'{name}.fc2.bias': np.zeros(k),
        })
        config_questions[name] = {'type': kind, 'options': options,
                                  'instructions': json.dumps(question.get('instructions')),
                                  'criteria': json.dumps(question.get('criteria'))}
        heads[name] = {'init': 'residual', 'temperature': SCORE_TEMPERATURE if kind == 'score' else 1.0,
                       'outputs': k, 'loss': decision.LOSSES[kind]}
    config = {
        'format': decision.FORMAT, 'format_version': decision.FORMAT_VERSION, 'base_model': 'gradiated/linden-1',
        'base_model_repo': 'gradiated/linden-1', 'base_model_revision': decision.FEATURE_REVISION,
        'serving_revision': REVISION, 'adapter': {'kind': 'frozen_head'},
        'head': {'kind': 'residual_mlp', 'hidden': width, 'activation': 'gelu_erf', 'layer_norm_eps': 1e-5},
        'pooling': 'answer_token', 'prompt_format': decision.PROMPT_FORMAT, 'prompt_sha256': decision.PROMPT_SHA256,
        'hidden_size': HIDDEN_SIZE, 'max_seq_len': 8192, 'questions': config_questions, 'heads': heads,
        'calibrated': False, 'head_file': decision.HEAD_FILE,
    }
    (directory / decision.CONFIG_FILE).write_text(json.dumps(config, indent=2))
    head_bundles.write_f32_safetensors(directory / decision.HEAD_FILE, tensors)
    model = f'{args.workspace}/{version}'
    print(json.dumps({'directory': str(directory), 'model': model, 'mode': args.mode}))


def post(url, body, token=None):
    request = urllib.request.Request(url.rstrip('/') + '/v1/systemone', data=json.dumps(body).encode(),
                                     headers={'content-type': 'application/json',
                                              **({'authorization': f'Bearer {token}'} if token else {})})
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            payload = json.loads(response.read())
    except urllib.error.HTTPError as error:
        raise SystemExit(f'{error.code}: {error.read().decode()[:500]}') from None
    return payload, (time.perf_counter() - started) * 1000


def ask(args):
    questions = json.loads(args.questions.read_text()) if args.questions else QUESTIONS
    state = json.loads(args.state) if args.state.startswith(('{', '[')) else args.state
    result, ms = post(args.url, {'model': args.model, 'state': state, 'questions': questions}, args.token)
    print(json.dumps({**result, 'client_ms': round(ms, 1)}, indent=2))


def differences(a, b, path=''):
    if isinstance(a, dict) and isinstance(b, dict) and set(a) == set(b):
        return [d for key in a for d in differences(a[key], b[key], f'{path}.{key}')]
    if isinstance(a, float) or isinstance(b, float):
        return [] if isinstance(a, (int, float)) and isinstance(b, (int, float)) else [(path, a, b)]
    return [] if a == b else [(path, a, b)]


def compare(args):
    questions = json.loads(args.questions.read_text()) if args.questions else QUESTIONS
    times = {'base': [], 'decision': []}
    worst = 0.0
    failures = []
    for _ in range(args.rounds):
        for state in STATES:
            base, base_ms = post(args.url, {'model': 'gradiated/linden-1', 'state': state, 'questions': questions},
                                 args.token)
            version, version_ms = post(args.url, {'model': args.version, 'state': state, 'questions': questions},
                                       args.token)
            times['base'].append(base_ms)
            times['decision'].append(version_ms)
            failures += differences(base['answers'], version['answers'])
            worst = max([worst] + [abs(x - y) for x, y in numbers(base['answers'], version['answers'])])
            if base['usage'] != version['usage']:
                failures.append(('usage', base['usage'], version['usage']))
    report = {'requests': len(times['base']), 'max_abs_difference': worst, 'structural_differences': failures[:10]}
    for name, values in times.items():
        report[f'{name}_ms'] = {'p50': round(statistics.median(values), 1), 'mean': round(statistics.fmean(values), 1),
                                'max': round(max(values), 1)}
    print(json.dumps(report, indent=2))
    if args.expect_identical and (failures or worst > args.tolerance):
        raise SystemExit(f'answers differ by {worst} (tolerance {args.tolerance}) or in structure')


def numbers(a, b):
    if isinstance(a, dict):
        for key in a:
            yield from numbers(a[key], b.get(key) if isinstance(b, dict) else None)
    elif isinstance(a, (int, float)) and not isinstance(a, bool) and isinstance(b, (int, float)):
        yield float(a), float(b)


def hidden(args):
    import numpy as np
    import requests
    from transformers import AutoTokenizer

    import prompt

    renderer = prompt.Renderer(AutoTokenizer.from_pretrained(args.checkpoint))
    session = requests.Session()
    out, prompts = {}, {}
    for index, state in enumerate(STATES):
        rendered = renderer.render(state, QUESTIONS)
        for name in QUESTIONS:
            text, keys = rendered.prompts[name]
            body = {'text': text, 'sampling_params': {'max_new_tokens': 1, 'temperature': 0.0},
                    'return_logprob': True, 'logprob_start_len': -1,
                    'token_ids_logprob': renderer.label_ids[:len(keys)], 'return_hidden_states': 'last'}
            meta = session.post(args.sglang_url.rstrip('/') + '/generate', json=body, timeout=300).json()['meta_info']
            got = {int(row[1]): row[0] for row in meta['output_token_ids_logprobs'][0]}
            h = np.asarray(meta['hidden_states'], dtype=np.float32)
            while h.ndim > 1:
                h = h[-1]
            out[f'{index}.{name}.h'] = h
            out[f'{index}.{name}.z'] = np.asarray([got[i] for i in renderer.label_ids[:len(keys)]], dtype=np.float32)
            prompts[f'{index}.{name}'] = text
    np.savez(args.out, **out)
    args.out.with_suffix('.prompts.json').write_text(json.dumps(prompts, indent=1))
    print(f'wrote {args.out} and {args.out.with_suffix(".prompts.json")}: {len(prompts)} prompts, '
          f'hidden {next(iter(out.values())).shape}')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    p = commands.add_parser('stage')
    p.add_argument('--out', type=Path, required=True)
    p.add_argument('--venv', type=Path, help='Also build the bundle Python environment here (uv)')
    p.set_defaults(run=stage)
    p = commands.add_parser('synth-bundle')
    p.add_argument('--out', type=Path, required=True, help='The --local-bundles directory')
    p.add_argument('--mode', choices=('identity', 'random'), default='identity')
    p.add_argument('--version', help='Version UUID (default: random)')
    p.add_argument('--workspace', default='00000000-0000-4000-8000-000000000000')
    p.add_argument('--questions', type=Path, help='SystemOne questions JSON (default: a choice, a noul and a score)')
    p.add_argument('--seed', type=int, default=0)
    p.set_defaults(run=synth_bundle)
    for name, run in (('ask', ask), ('compare', compare)):
        p = commands.add_parser(name)
        p.add_argument('--url', default='http://127.0.0.1:8020')
        p.add_argument('--token')
        p.add_argument('--questions', type=Path)
        if name == 'ask':
            p.add_argument('--model', default='gradiated/linden-1')
            p.add_argument('--state', default=STATES[0])
        else:
            p.add_argument('--version', required=True, help='<workspace UUID>/<version UUID>')
            p.add_argument('--rounds', type=int, default=5)
            p.add_argument('--expect-identical', action='store_true', help='For an identity bundle')
            p.add_argument('--tolerance', type=float, default=1e-4)
        p.set_defaults(run=run)
    p = commands.add_parser('hidden')
    p.add_argument('--sglang-url', required=True)
    p.add_argument('--checkpoint', type=Path, required=True, help='The linden-1 snapshot (tokenizer)')
    p.add_argument('--out', type=Path, default=Path('linden-hidden.npz'))
    p.set_defaults(run=hidden)
    args = parser.parse_args()
    args.run(args)


if __name__ == '__main__':
    main()

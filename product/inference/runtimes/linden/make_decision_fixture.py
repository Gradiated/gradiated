"""Write fixtures/decision_parity.json from grad's own decision-head code (needs torch and a grad checkout).

grad's ``grad_trainer.decision_heads`` holds the head the recipe trains (``ResidualHead``) and the serving reference
(``answer``). This builds one small head per question type with seeded weights (a trained-looking alpha and a nonzero
residual, both inits), runs given ``h``/``z`` through grad's torch module and its reference answer, and stores the
tensors, inputs, logits and answers. ``test_linden_service.py`` checks the runtime's float32 numpy head against them
to 1e-5. The fixture is small (hidden 64, head width 16): the math does not depend on the width, which the tests also
check at linden-1's 5,376 against a float64 reference.

    python make_decision_fixture.py --grad /path/to/grad
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys

HIDDEN_SIZE = 64
HEAD_WIDTH = 16
QUESTIONS = {
    'desk': {'type': 'choice', 'options': ['billing', 'shipping', 'returns'], 'init': 'residual', 'temperature': 1.3,
             'criteria': {'billing': 'Charges and refunds', 'shipping': 'Where my parcel is', 'returns': None}},
    'late': {'type': 'noul', 'options': ['true', 'false'], 'init': 'residual', 'temperature': 0.8,
             'criteria': {'true': 'The parcel is late', 'false': 'It is on time'}},
    'urgency': {'type': 'score', 'options': ['0', '1', '2', '3'], 'init': 'cold', 'temperature': 1.1,
                'criteria': ['routine', 'soon', {'level': 'urgent'}, 'critical']},
}
CASES = 4


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--grad', type=Path, required=True, help='A grad checkout with server/trainer/grad_trainer')
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parent / 'fixtures/decision_parity.json')
    args = parser.parse_args()
    sys.path.insert(0, str(args.grad / 'server/trainer'))
    import torch
    from grad_trainer import decision_heads as dh

    torch.manual_seed(20261203)
    out = {'source': source(args.grad), 'hidden_size': HIDDEN_SIZE, 'head_hidden': HEAD_WIDTH,
           'layer_norm_eps': dh.LAYER_NORM_EPS, 'questions': {}}
    for name, spec in QUESTIONS.items():
        kind, options = spec['type'], spec['options']
        outputs = dh.outputs_for(kind, options)
        head = dh.ResidualHead(HIDDEN_SIZE, outputs, spec['init'], hidden=HEAD_WIDTH)
        with torch.no_grad():  # a head that has moved away from its init, so every term matters
            head.alpha.fill_(0.0 if spec['init'] == 'cold' else 0.85)
            for parameter in (head.norm.weight, head.norm.bias, head.fc2.weight, head.fc2.bias):
                parameter.add_(torch.randn_like(parameter) * 0.3)
        head.eval()
        h = torch.randn(CASES, HIDDEN_SIZE) * 3 + 0.5
        # Log probabilities, as the runtime reads them: logits minus one constant per prompt.
        z = torch.log_softmax(torch.randn(CASES, len(options)) * 2, dim=-1)
        with torch.no_grad():
            logits = head(h, dh.base_logits(kind, z, outputs))
        tensors = {k: v.numpy() for k, v in dh.head_tensors(name, head).items()}
        cases = []
        for i in range(CASES):
            answer = dh.answer(kind, options, spec['criteria'], tensors, name, spec['temperature'], h[i].numpy(),
                               z[i].tolist())
            cases.append({'h': h[i].tolist(), 'z': z[i].tolist(), 'logits': logits[i].tolist(), 'answer': answer})
        out['questions'][name] = {
            'type': kind, 'options': options, 'init': spec['init'], 'temperature': spec['temperature'],
            'loss': dh.LOSSES[kind], 'outputs': outputs, 'criteria': spec['criteria'],
            'tensors': {k[len(name) + 1:]: v.tolist() for k, v in tensors.items()}, 'cases': cases}
    args.output.parent.mkdir(exist_ok=True)
    args.output.write_text(json.dumps(out, separators=(',', ':')) + '\n')
    print(f'wrote {args.output}')


def source(grad):
    def git(*command):
        return subprocess.run(['git', '-C', str(grad), *command], capture_output=True, text=True).stdout.strip()

    path = 'server/trainer/grad_trainer/decision_heads.py'
    import hashlib
    return {'repository': 'Gradiated/grad', 'commit': git('rev-parse', 'HEAD'), 'file': path,
            'file_sha256': hashlib.sha256((grad / path).read_bytes()).hexdigest(),
            'uncommitted': bool(git('status', '--porcelain', '--', path))}


if __name__ == '__main__':
    main()

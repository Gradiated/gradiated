"""Fetch grad's chat renderer and router policy at one pinned commit, verified by SHA-256.

The router runtime renders prompts and applies routing policy with grad's own code, so
training and serving cannot drift. ``source.json`` pins the commit and every file's hash.

    python vendor.py           # verify the committed copies against source.json
    python vendor.py --update COMMIT   # fetch COMMIT, rewrite the copies and source.json
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "source.json"
FILES = {
    "server/trainer/grad_trainer/errors.py": "vendor/grad_trainer/errors.py",
    "server/trainer/grad_trainer/multimodal.py": "vendor/grad_trainer/multimodal.py",
    "server/trainer/grad_trainer/templates.py": "vendor/grad_trainer/templates.py",
    "sdks/python/grad/router.py": "vendor/grad_router.py",
    "spec/fixtures/router_policy.json": "vendor/router_policy.json",
    # Data only (it imports torch): service.render_probe() reads RENDER_PROBE from it with ast.
    "server/trainer/grad_trainer/recipes/router.py": "vendor/router_recipe.py.txt",
}


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify(root=ROOT):
    manifest = json.loads((root / "source.json").read_text())
    for upstream, local in FILES.items():
        if sha256(root / local) != manifest["files"][upstream]:
            raise RuntimeError(f"{local} does not match {upstream} at {manifest['commit']}")
    return manifest


def update(commit):
    hashes = {}
    for upstream, local in FILES.items():
        url = f"https://raw.githubusercontent.com/{json.loads(SOURCE.read_text())['repository']}/{commit}/{upstream}"
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read(4 * 1024 * 1024)
        target = ROOT / local
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        hashes[upstream] = hashlib.sha256(data).hexdigest()
    (ROOT / "vendor/grad_trainer/__init__.py").write_text(
        '"""grad_trainer\'s chat renderer only, vendored by vendor.py; not the trainer package."""\n')
    manifest = {"repository": "Gradiated/grad", "commit": commit, "files": hashes}
    SOURCE.write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--update", metavar="COMMIT")
    args = parser.parse_args()
    if args.update:
        update(args.update)
    print(json.dumps(verify(), indent=2))
    sys.exit(0)

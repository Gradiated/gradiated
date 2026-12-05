#!/usr/bin/env python3
"""Vendor @gradiated/auth from a Gradiated/grad commit (docs/AUTH_TOKENS.md §6.1).

The product API and MCP depend on `file:../../vendor/gradiated-auth-<commit>.tgz`,
the `pnpm pack` of grad's `auth/typescript` at that commit. pnpm records the
tarball's integrity in the lockfile, and the Docker build copies `vendor/`, so
installs need neither GitHub nor a build step.

    gradiated-auth.py --commit <sha>   re-pin: pack that commit, replace the tarball,
                                       point both package.json files at it
                                       (then run `pnpm install` in product/)
    gradiated-auth.py --check          rebuild the pinned commit's tarball and
                                       require the same contents (CI)

`pnpm pack` writes the same tar for the same pnpm version (the repository pins
it), but gzips it with Node's zlib, whose output differs between Node versions.
So --check compares the archives' contents, each file's path, mode and bytes,
not the compressed bytes; the lockfile pins the vendored file's integrity.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VENDOR = ROOT / 'product' / 'vendor'
MANIFESTS = (ROOT / 'product/services/api/package.json', ROOT / 'product/services/mcp/package.json')
PACKAGE = '@gradiated/auth'
SUBDIR = 'auth/typescript/'
COMMIT = re.compile(r'^[0-9a-f]{40}$')
SPEC = re.compile(r'^file:\.\./\.\./vendor/gradiated-auth-([0-9a-f]{40})\.tgz$')


def tarball_name(commit: str) -> str:
    return f'gradiated-auth-{commit}.tgz'


def pinned() -> str:
    commits = set()
    for manifest in MANIFESTS:
        spec = json.loads(manifest.read_text())['dependencies'].get(PACKAGE, '')
        match = SPEC.match(spec)
        if not match:
            sys.exit(f'{manifest.relative_to(ROOT)}: {PACKAGE} is {spec!r}, not file:../../vendor/gradiated-auth-<commit>.tgz')
        commits.add(match.group(1))
    if len(commits) != 1:
        sys.exit(f'The API and MCP pin different commits: {sorted(commits)}')
    return commits.pop()


def pack(commit: str) -> bytes:
    """The pnpm pack of grad's auth/typescript at `commit`."""
    url = f'https://codeload.github.com/Gradiated/grad/tar.gz/{commit}'
    with urllib.request.urlopen(url, timeout=60) as response:
        archive = response.read()
    with tempfile.TemporaryDirectory() as scratch:
        source = Path(scratch) / 'source'
        with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as tar:
            members = []
            for member in tar.getmembers():
                _, _, inner = member.name.partition('/')
                if not inner.startswith(SUBDIR) or not (member.isfile() or member.isdir()):
                    continue
                relative = inner[len(SUBDIR):]
                if not relative or relative.startswith('/') or '..' in Path(relative).parts:
                    continue
                member.name = relative
                members.append(member)
            if not members:
                sys.exit(f'grad@{commit} has no {SUBDIR}')
            tar.extractall(source, members=members, filter='data')
        out = Path(scratch) / 'out'
        subprocess.run(['pnpm', 'pack', '--pack-destination', str(out)], cwd=source, check=True,
                       stdout=subprocess.DEVNULL)
        (packed,) = out.glob('*.tgz')
        return packed.read_bytes()


def contents(archive: bytes) -> list[tuple[str, int, str]]:
    """Each file of a packed tarball: path, mode and content digest."""
    entries = []
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as tar:
        for member in tar.getmembers():
            if not member.isfile():
                continue
            data = tar.extractfile(member).read()
            entries.append((member.name, member.mode, hashlib.sha256(data).hexdigest()))
    return sorted(entries)


def repin(commit: str) -> None:
    data = pack(commit)
    VENDOR.mkdir(exist_ok=True)
    for old in VENDOR.glob('gradiated-auth-*.tgz'):
        old.unlink()
    (VENDOR / tarball_name(commit)).write_bytes(data)
    for manifest in MANIFESTS:
        text = manifest.read_text()
        replaced = re.sub(r'("@gradiated/auth": )"[^"]*"', rf'\1"file:../../vendor/{tarball_name(commit)}"', text)
        manifest.write_text(replaced)
    print(f'Vendored grad@{commit} ({hashlib.sha256(data).hexdigest()}). Now run `pnpm install` in product/.')


def check() -> None:
    commit = pinned()
    vendored = VENDOR / tarball_name(commit)
    if not vendored.is_file():
        sys.exit(f'{vendored.relative_to(ROOT)} is missing')
    others = [path.name for path in VENDOR.glob('gradiated-auth-*.tgz') if path != vendored]
    if others:
        sys.exit(f'Stale tarballs in product/vendor: {others}')
    expected = contents(pack(commit))
    actual = contents(vendored.read_bytes())
    if expected != actual:
        differing = sorted({entry[0] for entry in set(expected) ^ set(actual)})
        sys.exit(f'{vendored.name} differs from packing grad@{commit} in: {", ".join(differing)}. '
                 f'Re-run with --commit {commit}.')
    print(f'{vendored.name} has the contents of grad@{commit}: {len(actual)} files.')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--commit', help='the full Gradiated/grad commit to vendor')
    mode.add_argument('--check', action='store_true', help='rebuild the pinned tarball and compare bytes')
    args = parser.parse_args()
    if args.check:
        check()
        return
    if not COMMIT.match(args.commit):
        sys.exit('--commit takes a full 40-character commit SHA')
    repin(args.commit)


if __name__ == '__main__':
    main()

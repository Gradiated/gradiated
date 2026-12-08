"""Track changed bindings through TypeScript imports and re-exports at the PR revision."""
import argparse
from collections import defaultdict
from functools import lru_cache
import gzip
import json
from pathlib import Path
import posixpath
import re
import sqlite3
import subprocess
import zlib

import numpy as np
from tree_sitter import Language, Parser
import tree_sitter_typescript as ts

from dependency import CODE, DYNAMIC, ENV, EXTS, aliases, git, tree

PARSERS = {False: Parser(Language(ts.language_typescript())), True: Parser(Language(ts.language_tsx()))}
TOKEN = re.compile(rb"[A-Za-z_$][\w$]*")
TYPES = {"interface_declaration", "type_alias_declaration", "ambient_declaration", "empty_statement", "comment"}
MANIFEST_FIELDS = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "resolutions", "overrides")


def text(node):
    return node.text.decode("utf8", "replace") if node else ""


def binding(spec):
    name = text(spec.child_by_field_name("name"))
    return name, text(spec.child_by_field_name("alias")) or name


def describe(raw, jsx):
    """For each imported binding, retain the public bindings whose implementation uses it."""
    root = PARSERS[jsx].parse(raw).root_node
    units = []
    imports = []
    exports = defaultdict(set)
    direct = []
    for stmt in root.named_children:
        declaration = stmt
        exported = stmt.type == "export_statement"
        public_default = exported and any(c.type == "default" for c in stmt.children)
        spec = text(stmt.child_by_field_name("source"))[1:-1]
        if stmt.type == "import_statement":
            if re.match(rb"import\s+type\b", stmt.text):
                continue
            clause = next((c for c in stmt.named_children if c.type == "import_clause"), None)
            if clause is None:
                if spec:
                    direct.append((spec, "*", "!"))
                continue
            for child in clause.named_children:
                if child.type == "identifier":
                    imports.append((spec, "default", text(child)))
                elif child.type == "namespace_import":
                    imports.append((spec, "*", text(child.named_children[-1])))
                elif child.type == "named_imports":
                    for item in child.named_children:
                        if item.type == "import_specifier" and not item.text.startswith(b"type "):
                            original, local = binding(item)
                            imports.append((spec, original, local))
            continue
        if exported:
            if re.match(rb"export\s+type\b", stmt.text):
                continue
            clause = next((c for c in stmt.named_children if c.type in ("export_clause", "namespace_export")), None)
            if clause or spec:
                if clause and clause.type == "export_clause":
                    for item in clause.named_children:
                        if item.type != "export_specifier" or item.text.startswith(b"type "):
                            continue
                        original, public = binding(item)
                        if spec:
                            direct.append((spec, original, public))
                        else:
                            exports[original].add(public)
                elif spec:
                    public = text(clause.named_children[-1]) if clause and clause.named_children else "="
                    direct.append((spec, "*", public))
                if spec:
                    units.append(("!", stmt.start_point.row+1, stmt.end_point.row+1, set()))
                continue
            declaration = stmt.child_by_field_name("declaration") or stmt.child_by_field_name("value")
            if declaration is None:
                continue
        if declaration.type in TYPES:
            continue
        pieces = ([n for n in declaration.named_children if n.type == "variable_declarator"]
                  if declaration.type in ("lexical_declaration", "variable_declaration") else [declaration])
        for node in pieces:
            name = text(node.child_by_field_name("name"))
            if not name or not re.fullmatch(r"[\w$]+", name):
                name = "default" if public_default else "!"
            if exported:
                exports[name].add("default" if public_default else name)
            refs = {t.decode() for t in TOKEN.findall(node.text)}
            units.append((name, node.start_point.row+1, node.end_point.row+1, refs))
    locals_ = {u[0] for u in units} | {local for _, _, local in imports}
    # A private helper can affect more than one exported declaration.
    reverse = defaultdict(set)
    for name, _, _, refs in units:
        for ref in (refs & locals_) - {name, "!"}:
            reverse[ref].add(name)
    @lru_cache(maxsize=None)
    def public_for(local):
        visited = {local}
        pending = [local]
        public = set()
        while pending:
            current = pending.pop()
            public.update(exports.get(current, ()))
            if current == "!":
                public.add("!")
            new = reverse.get(current, set()) - visited
            visited.update(new)
            pending.extend(new)
        return tuple(sorted(public))
    edges = set(direct)
    for spec, original, local in imports:
        for public in public_for(local):
            edges.add((spec, original, public))
    for match in DYNAMIC.finditer(raw.decode("utf8", "replace")):
        if match.group(1) != "jest.mock":
            edges.add((match.group(2), "*", "*"))
    spans = [(lo, hi, public_for(name)) for name, lo, hi, _ in units if public_for(name)]
    return sorted(edges), spans


def change_lines(repo, case):
    files = [p for p in case["src"] if CODE.search(p) and not re.search(r"\.(test|spec)\.[jt]sx?$", p)]
    touched = defaultdict(list)
    if not files:
        return touched
    patch = git(repo, "diff", "--no-ext-diff", "--no-renames", "-U0", case["merge_base"], case["sha"], "--", *files)
    path = None
    for line in patch.splitlines():
        if line.startswith(b"diff --git "):
            path = None
        elif line.startswith(b"+++ b/"):
            path = line[6:].decode("utf8", "surrogateescape")
        elif path and line.startswith(b"@@ "):
            match = re.match(rb"@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", line)
            if match:
                lo = max(1, int(match[1]))
                count = int(match[2] or 1)
                touched[path].append((lo, lo+max(1,count)-1))
    return touched


def packages(repo, case):
    changed = set()
    for path in case["src"]:
        if path.rsplit("/", 1)[-1] != "package.json":
            continue
        values = []
        for sha in (case["merge_base"], case["sha"]):
            result = subprocess.run(["git", "-C", str(repo), "show", sha+":"+path], env=ENV, capture_output=True)
            try:
                payload = json.loads(result.stdout) if result.returncode == 0 else {}
            except ValueError:
                payload = {}
            flat = {}
            for group in [payload.get(k, {}) for k in MANIFEST_FIELDS] + [payload.get("pnpm", {}).get("overrides", {})]:
                if isinstance(group, dict):
                    flat.update(group)
            values.append(flat)
        old, new = values
        changed.update(k for k in old.keys() | new.keys() if old.get(k) != new.get(k))
    return changed


class ModuleCache:
    def __init__(self, path, repo):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS module (key TEXT PRIMARY KEY, payload BLOB NOT NULL)")
        self.pipe = subprocess.Popen(["git", "-C", str(repo), "cat-file", "--batch"], env=ENV,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    @lru_cache(maxsize=60000)
    def get(self, oid, jsx):
        key = oid.decode() + ("x" if jsx else "")
        row = self.db.execute("SELECT payload FROM module WHERE key=?", (key,)).fetchone()
        if row:
            return json.loads(zlib.decompress(row[0]))
        self.pipe.stdin.write(oid+b"\n")
        self.pipe.stdin.flush()
        head = self.pipe.stdout.readline().split()
        if len(head) != 3:
            raise ValueError(f"unavailable historical blob {oid!r}")
        raw = self.pipe.stdout.read(int(head[2]))
        assert self.pipe.stdout.read(1) == b"\n"
        data = describe(raw[:900_000], jsx)
        self.db.execute("INSERT INTO module VALUES(?,?)", (key,zlib.compress(json.dumps(data).encode(), 2)))
        return data

    def close(self):
        self.db.commit()
        self.db.close()
        self.pipe.stdin.close()
        self.pipe.wait()


def build(repo, case, paths, cache):
    files = tree(repo, case["sha"])
    rules = aliases(repo, case["sha"])
    @lru_cache(maxsize=None)
    def resolve(folder, spec):
        if spec.startswith("."):
            stems = [posixpath.normpath(posixpath.join(folder, spec))]
        else:
            stems = [posixpath.join(dest, spec[len(key):]) if star else dest
                     for key, dest, star in rules if (star and spec.startswith(key)) or (not star and spec == key)]
            stems.append(spec)
        for stem in stems:
            alternatives = (stem, stem.rsplit(".",1)[0]) if stem.endswith((".js",".mjs")) else (stem,)
            for alt in alternatives:
                for ext in EXTS:
                    if alt+ext in files:
                        return alt+ext
        return None
    changed = change_lines(repo, case)
    external = packages(repo, case)
    # Node keys contain the source module and public name, with ! for module side effects.
    exact, wildcard = defaultdict(list), defaultdict(list)
    seeds, external_seeds = set(), set()
    for path, oid in files.items():
        edges, spans = cache.get(oid, path.endswith("x"))
        if path in changed:
            names = {name for lo,hi,pubs in spans if any(a <= hi and b >= lo for a,b in changed[path]) for name in pubs}
            seeds.update((path, name) for name in names or {"*"})
        folder = posixpath.dirname(path)
        for spec, name, public in edges:
            target = resolve(folder, spec)
            if target:
                if name == "*":
                    wildcard[target].append((path, public))
                else:
                    exact[target, name].append((path, public))
            elif external:
                parts = spec.split("/")
                package = "/".join(parts[:2]) if spec.startswith("@") else parts[0]
                if package in external:
                    external_seeds.add((path, public if public != "=" else "*"))
    all_edges = defaultdict(list)
    for (target, _), users in exact.items():
        all_edges[target].extend(users)
    idx = {p:i for i,p in enumerate(paths)}
    def propagate(start):
        matrix = np.zeros((len(paths), 8), dtype=np.float32)
        frontier = {item:1.0 for item in start}
        for depth in range(7):
            next_frontier = defaultdict(float)
            for (path, name), strength in frontier.items():
                if path in idx:
                    matrix[idx[path], depth] += strength
                    matrix[idx[path], 7] = max(matrix[idx[path], 7], strength / (1 + depth))
                if depth == 6:
                    continue
                users = all_edges[path] if name == "*" else exact.get((path, name), ())
                forward = set(users) | set(wildcard.get(path, ()))
                norm = max(1,len(forward)) ** .58
                for target, exported in forward:
                    binding_name = name if exported == "=" else exported
                    next_frontier[target,binding_name] += strength / norm
            frontier = next_frontier
        return np.log1p(100*matrix)
    return np.column_stack((propagate(seeds), propagate(external_seeds))), len(seeds), len(external)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("repo", type=Path)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--cases", default="cases.json")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    records = sorted(json.loads((args.dataset / args.cases).read_text()), key=lambda c: c.get("day", ""))
    cache = ModuleCache(args.cache, args.repo)
    try:
        for case in records:
            sha = case["sha"]
            dest = args.out / (sha + ".npz")
            if dest.exists():
                continue
            with gzip.open(args.dataset / "inputs" / (sha + ".json.gz"), "rt") as fp:
                paths = json.load(fp)["paths"]
            x, seeds, external = build(args.repo, case, paths, cache)
            assert x.shape == (len(paths),16) and np.isfinite(x).all()
            temp = dest.with_suffix(".tmp.npz")
            np.savez_compressed(temp, x=x, paths=paths)
            temp.replace(dest)
            cache.db.commit()
            print(sha[:10],len(paths),seeds,external,int(np.count_nonzero(x.max(axis=1))),flush=True)
    finally:
        cache.close()


if __name__ == "__main__":
    main()

"""Build exact per-commit match lists and compact diff/test inputs."""
import gzip
import json
import os
from pathlib import Path
import re
import subprocess
import sys

repo, cases_path, universes_path, target = map(Path, sys.argv[1:5])
cases = {r['sha']:r for r in json.loads(cases_path.read_text())}
env = dict(os.environ, GIT_NO_LAZY_FETCH='1', GIT_TERMINAL_PROMPT='0')
keep = re.compile(r'^\s*(import |from \S+ import|class |def test|async def test|describe\(|it\(|test\(|it\.each|test\.each|jest\.mock|vi\.mock)')


def git(*args):
    return subprocess.check_output(['git','-C',str(repo),*args],env=env,timeout=60)


def diff(e):
    paths = e['src']
    value = git('diff','-U0','--no-renames','--no-color',e['merge_base'],e['sha'],'--',*paths[:60]).decode(errors='replace')
    sections = []
    for part in value.split('\ndiff --git '):
        path = re.search(r'\+\+\+ b/(\S+)|--- a/(\S+)',part)
        changed = [line for line in part.splitlines() if line.startswith(('+','-'))
                   and not line.startswith(('+++','---')) and line[1:].strip()]
        if path:
            sections.append('## '+(path.group(1) or path.group(2))+'\n'+'\n'.join(changed)[:2200])
    return ('Changed files: '+', '.join(paths[:30])+'\n'+'\n'.join(sections))[:6000]


def tree(sha):
    result = {}
    for entry in git('ls-tree','-rz',sha).split(b'\0'):
        if not entry:
            continue
        header,path=entry.split(b'\t',1)
        _,kind,oid=header.split()
        if kind==b'blob':
            result[path.decode(errors='surrogateescape')]=oid
    return result


def blob_excerpt(path, oid, process):
    if oid is None:
        return None
    process.stdin.write(oid+b'\n')
    process.stdin.flush()
    header=process.stdout.readline().split()
    if not header or header[-1]==b'missing':
        return None
    size=int(header[-1])
    raw=process.stdout.read(size)
    assert process.stdout.read(1)==b'\n'
    lines=raw[:60000].decode(errors='replace').splitlines()
    head=[line for line in lines[:25] if line.strip()]
    declarations=[line.strip()[:160] for line in lines[25:] if keep.match(line)]
    return ('Test file: '+path+'\n'+'\n'.join(head)+'\n...\n'+'\n'.join(declarations))[:2400]


target.mkdir(parents=True,exist_ok=True)
cache={}
with subprocess.Popen(['git','-C',str(repo),'cat-file','--batch'],env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as proc:
    for row in map(json.loads,universes_path.open()):
        sha=row['sha']
        if 'error' in row or not row.get('paths'):
            print('skip',sha[:10],row.get('error'),flush=True)
            continue
        e=cases[sha]
        paths=row['paths']
        if len(set(paths))!=e['n_universe_run'] or set(e['gold'])-set(paths):
            print('skip mismatched universe',sha[:10],len(paths),e['n_universe_run'],flush=True)
            continue
        try:
            base=tree(e['merge_base'])
            head=tree(sha)
            query=diff(e)
        except subprocess.SubprocessError as exc:
            print('skip git data',sha[:10],str(exc)[:200],flush=True)
            continue
        docs=[]
        missing=0
        for path in paths:
            oid=base.get(path) or head.get(path)
            key=path,oid
            if key not in cache:
                cache[key]=blob_excerpt(path,oid,proc)
            excerpt=cache[key]
            if excerpt is None and head.get(path)!=oid:
                excerpt=blob_excerpt(path,head.get(path),proc)
            missing+=excerpt is None
            docs.append(excerpt or 'Test file: '+path)
        with gzip.open(target/f'{sha}.json.gz','wt') as f:
            json.dump({'sha':sha,'query':query,'paths':paths,'docs':docs,'missing':missing},f)
        print('built',sha[:10],len(docs),missing,flush=True)
    proc.stdin.close()

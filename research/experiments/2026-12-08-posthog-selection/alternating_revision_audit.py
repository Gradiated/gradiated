"""Recheck every known natural failing suite at independently prepared head and base worktrees."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import signal
import subprocess


def read(path):
    return json.loads(path.read_bytes())


def plan(n, panels, out):
    cases = {r["sha"]: r for r in read(n / "fresh-v2/blind-cases.json")}
    rows = {}
    for folder, cohorts in zip(panels, (("ci_full", "ci_forward_reserve", "october_checks", "october_replication", "repair_parents"),
                                       ("repair_followon", "frontend_repair_full")), strict=True):
        report = read(folder / "ref-module-astra.json")
        for group in cohorts:
            raw = report.get(group, {})
            assert raw.get("paired", 0) == raw.get("eligible", 0)
            for r in raw.get("per_change", []):
                s = r["sha"]
                value = dict(sha=s, base=cases[s]["merge_base"], pr=r["pr"], suites=sorted(r["gold"]))
                if s in rows:
                    assert all(rows[s][k] == v for k, v in value.items())
                    rows[s]["cohorts"].append(group)
                else:
                    rows[s] = dict(value, cohorts=[group])
    out.write_text(json.dumps(list(rows.values()), indent=2) + "\n")


def execute(repo, scratch, out, frame):
    env = dict(PATH=str(Path.home() / "node/bin") + ":" + os.environ["PATH"], HOME=str(Path.home()),
               TZ="UTC", CI="1", LANG="C.UTF-8", NODE_OPTIONS="--max-old-space-size=6144", GIT_TERMINAL_PROMPT="0")

    def command(cmd, cwd, timeout, require=True):
        with subprocess.Popen(list(map(str, cmd)), cwd=cwd, env=env, stdout=subprocess.DEVNULL,
                              stderr=subprocess.PIPE, start_new_session=True) as proc:
            try:
                _, error = proc.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.communicate()
                raise
            if require and proc.returncode:
                raise RuntimeError(f"{cmd[0]} {cmd[1]} exited {proc.returncode}: " + error[-200:].decode(errors="replace"))

    def prepare(wt, rev):
        if not (wt / ".git").exists():
            command(["git", "worktree", "add", "--detach", wt, rev], repo, 300)
        else:
            command(["git", "checkout", "--detach", "-qf", rev], wt, 300)
        command(["git", "clean", "-qfdx", "-e", "node_modules", "-e", "**/node_modules"], wt, 300)
        command(["pnpm", "install", "--frozen-lockfile", "--prefer-offline", "--ignore-scripts"], wt, 900)
        command(["pnpm", "run", "build:products"], wt / "frontend", 480)

    def test(wt, paths, cache):
        dest = wt / ".selector-audit-report.json"
        dest.unlink(missing_ok=True)
        cmd = ["pnpm", "exec", "jest", "--ci", "--forceExit", "-w", "2", "--cacheDirectory", cache, "--json",
               "--outputFile", dest, "--runTestsByPath", *["../" + p for p in paths]]
        command(cmd, wt / "frontend", 480, require=False)
        results = {}
        for r in read(dest)["testResults"]:
            path = Path(r["name"]).relative_to(wt).as_posix()
            assert path in paths and path not in results
            assertions = r["assertionResults"]
            failed = sorted({a["fullName"] for a in assertions if a["status"] == "failed"})
            if re.search(r"Cannot find module|Could not locate module|Cannot find package", r.get("message") or ""):
                status = "setup"
            elif r["status"] == "failed" and failed:
                status = "fail"
            elif r["status"] == "passed" and any(a["status"] == "passed" for a in assertions):
                status = "pass"
            else:
                status = "other"
            results[path] = dict(status=status, failures=failed)
        assert set(results) == set(paths)
        return results

    scratch = scratch.resolve()
    scratch.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    cases = read(frame)
    def worker(i):
        trees = {k: scratch / f"worker-{i}-{k}" for k in ("head", "base")}
        for c in cases[i::6]:
            s = c["sha"]
            dest = out / (s + ".json")
            if dest.exists():
                continue
            try:
                for side, rev in (("head", s), ("base", c["base"])):
                    prepare(trees[side], rev)
                rounds = []
                for j in range(3):
                    order = ["head", "base"] if (int(s[:2], 16) + j) % 2 == 0 else ["base", "head"]
                    vals = {k: test(trees[k], c["suites"], scratch / f"cache-{s}-{k}") for k in order}
                    rounds.append(dict(order=order, **vals))
                rep = dict(rounds=rounds)
            except (OSError, RuntimeError, AssertionError, ValueError, subprocess.TimeoutExpired) as exc:
                rep = dict(error=str(exc)[:280])
            temp = dest.with_suffix(".tmp")
            temp.write_text(json.dumps(dict(**c, **rep)))
            temp.replace(dest)
            print(s[:10], "error" if "error" in rep else "complete", flush=True)
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(worker, range(6)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    p = sub.add_parser("plan")
    for x in ("night", "initial", "followon", "out"):
        p.add_argument(x, type=Path)
    p = sub.add_parser("run")
    for x in ("repo", "scratch", "out", "frame"):
        p.add_argument(x, type=Path)
    args = parser.parse_args()
    if args.action == "plan":
        plan(args.night, (args.initial, args.followon), args.out)
    else:
        execute(args.repo, args.scratch, args.out, args.frame)


if __name__ == "__main__":
    main()

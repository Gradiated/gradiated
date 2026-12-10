"""Build the PostHog Signals environment-simulator SFT dataset (Filter #1, packed multi-turn).

Reads the private replay archive (Signals research runs, PostHog US, Nov 4 - Dec 1 2026),
role-flips each run so the *environment* is the assistant, and writes one chat per run:

  system:    short simulator prompt
  user:      [END_USER] ... / [AGENT_MESSAGE] ... / [AGENT_TOOL_CALL name=<tool>]\n<compact JSON>
  assistant: raw tool response

Parallel tool calls become sequential call -> output pairs. Each assistant turn carries a
``mask`` flag (truncated / incomplete response) and a metric ``label`` in a side table; the
trainer render later maps loss islands to turns and zeroes masked ones.

Output (ignored, private): .agents/runtime/learning-env/dataset/{train,eval}.jsonl, meta.json

Modes (see explainer.html): spec = Filter #1, runs <= ~30k est. tokens trained whole; truncate (A) = every
run, cut at 32,768 by tr.render; windows (B) = every run split into windows, each later one restarting with
the task prompt + ~8k tokens of carried history (weight 0). Same runs in -> same team split in every mode.

Usage: python build_dataset.py [--mode spec|truncate|windows] [--min-est N] [--out DIR] [--shard-stride 8]
"""
from __future__ import annotations

import argparse
import collections
import glob
import hashlib
import json
import os
import re
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ARCHIVE = "/srv/rsync-upload/signals-research-28d/dataset"
OUT = Path(__file__).resolve().parents[3] / ".agents/runtime/learning-env/dataset"
SEED = "posthog-env-sim-20261209-v1"

SYSTEM_PROMPT = (
    "You are an environment simulator for a software research agent. The agent investigates "
    "product-analytics signals using a shell (Bash, with git, gh, grep and a checked-out code "
    "repository), PostHog MCP tools (SQL over events, trends, error tracking, a shared scratchpad, "
    "project metadata) and bookkeeping tools. Each user turn shows any new end-user or agent "
    "text, then exactly one tool call. Reply with only the raw response that tool would return "
    "to the agent: exact output text or JSON, no commentary, no markdown fences that the tool "
    "would not produce. Keep state consistent with everything earlier in the conversation."
)

# Responses the harness cut or replaced: their content is not the real tool output.
TRUNC = re.compile(
    r"(…\[truncated\]|\.\.\.truncated|<persisted-output>|Output too large \(|"
    r"exceeds maximum allowed tokens|\[\.\.\. ?\d+ (?:more )?(?:lines|characters) truncated|"
    r"lines truncated\]|characters truncated\])",
    re.I,
)
REMINDER = re.compile(r"\s*<system-reminder>.*?</system-reminder>\s*", re.S)
HARNESS_USER_TEXT = {"Tool loaded."}
THINK_TAG = re.compile(r"</?think>")
CHARS_PER_TOKEN = 3.0  # conservative estimate; calibrated against tr.render in train.py
MAX_EST_TOKENS = 30_000  # Filter #1 limit
WINDOW_EST = 33_000  # windows mode: window budget, about 29.8k rendered tokens, so tr.render never cuts one
CARRY_EST = 8_000  # windows mode: recent history carried into each later window, as no-loss context


def strip_reminders(text: str) -> str:
    return REMINDER.sub("\n", text).strip()


def render_result(content) -> tuple[str, bool]:
    """Tool result -> (text, incomplete)."""
    if content is None:
        return "", True
    if isinstance(content, str):
        return strip_reminders(content), False
    parts, incomplete = [], False
    for block in content:
        kind = block.get("type")
        if kind == "text":
            parts.append(block["text"])
        elif kind == "tool_reference":
            parts.append(json.dumps({"type": "tool_reference", "tool_name": block.get("tool_name")}, separators=(",", ":")))
        else:  # images and other media cannot be simulated as text
            parts.append(f"[{kind}]")
            incomplete = True
    return strip_reminders("\n".join(parts)), incomplete


BASH_FAMILIES = {
    "git": "git", "gh": "gh", "grep": "search", "rg": "search", "find": "search", "ls": "search",
    "sed": "read", "cat": "read", "head": "read", "tail": "read", "wc": "read", "awk": "read",
    "curl": "net", "for": "loop", "while": "loop",
}


def tool_label(name: str, args) -> str:
    """Metric label: PostHog exec split by sub-command, Bash by command family."""
    cmd = args.get("command", "") if isinstance(args, dict) else ""
    if name == "mcp__posthog__exec" and cmd:
        toks = cmd.split()
        return "posthog." + (toks[1] if len(toks) > 1 and toks[0] == "call" else "+".join(toks[:2]))
    if name == "Bash" and cmd:
        segs = [s.strip() for s in re.split(r"&&|;|\n", cmd) if s.strip()]
        segs = [s for s in segs if not s.startswith(("cd ", "export ")) and not re.match(r"^[A-Za-z_]+=", s)] or segs
        head = segs[0].split()[0] if segs and segs[0].split() else ""
        return "bash." + BASH_FAMILIES.get(head, "other")
    return name.replace("mcp__posthog-code-tools__", "")


def convert_run(row) -> dict | None:
    gens = [e for e in row["replay_events"] if e["event"] == "$ai_generation" and e.get("input")]
    if not gens:
        return None
    msgs = max(gens, key=lambda e: len(e["input"]))["input"]
    results = {}
    for m in msgs:
        if m["role"] == "user" and isinstance(m["content"], list):
            for b in m["content"]:
                if b.get("type") == "tool_result":
                    results[b["tool_use_id"]] = b
    chat = [{"role": "system", "content": SYSTEM_PROMPT}]
    turns = []  # side table per assistant turn
    pending: list[str] = []
    for m in msgs:
        role, content = m["role"], m["content"]
        if role == "system":
            continue
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
        for b in blocks:
            kind = b.get("type")
            if kind == "text":
                text = strip_reminders(b["text"])
                if not text or text in HARNESS_USER_TEXT:
                    continue
                pending.append(("[END_USER]\n" if role == "user" else "[AGENT_MESSAGE]\n") + text)
            elif kind == "tool_use" and role == "assistant":
                args = b.get("input")
                call = f"[AGENT_TOOL_CALL name={b['name']}]\n" + json.dumps(args, separators=(",", ":"), ensure_ascii=False)
                res = results.get(b["id"])
                text, incomplete = render_result(res.get("content") if res else None)
                truncated = bool(TRUNC.search(text))
                chat.append({"role": "user", "content": "\n\n".join(pending + [call])})
                chat.append({"role": "assistant", "content": text})
                turns.append({
                    "tool": b["name"],
                    "label": tool_label(b["name"], args),
                    "mask": bool(incomplete or truncated or res is None),
                    "reason": "missing" if res is None else "incomplete" if incomplete else "truncated" if truncated else None,
                    "is_error": bool(res and res.get("is_error")),
                })
                pending = []
            # thinking blocks (signatures only) and tool_result blocks are consumed above
    if not turns:
        return None
    chars = sum(len(m["content"]) for m in chat)
    return {
        "task_run_id": row["task_run_id"],
        "task_id": row.get("task_id"),
        "team": str(row["originating_team_id"]),
        "messages": chat,
        "turns": turns,
        "chars": chars,
        "est_tokens": int(chars / CHARS_PER_TOKEN) + 8 * len(chat),
        "n_gens": len(gens),
    }


def process_shard(path: str) -> list[dict]:
    raw = subprocess.run(["zstd", "-dc", "--", path], capture_output=True, check=True).stdout
    out = []
    for line in raw.splitlines():
        conv = convert_run(json.loads(line))
        if conv is not None:
            conv["shard"] = os.path.relpath(path, ARCHIVE)
            out.append(conv)
    return out


def windows(conv: dict, budget: float = WINDOW_EST, carry: float = CARRY_EST) -> list[dict]:
    """Option B: split a run into consecutive windows of whole call/response pairs. A window after the
    first restarts with the task prompt plus the most recent pairs (<= carry) as no-loss context, so
    each response is trained once. A pair that cannot fit even in an empty window is dropped."""
    msgs, turns = conv["messages"], conv["turns"]
    est = lambda text: len(text) / CHARS_PER_TOKEN + 8  # noqa: E731 - same estimate as est_tokens
    pair = [est(msgs[1 + 2 * k]["content"]) + est(msgs[2 + 2 * k]["content"]) for k in range(len(turns))]
    first = msgs[1]["content"]
    cut = first.rfind("[AGENT_TOOL_CALL")
    head = first[:cut].rstrip() if cut > 0 else ""  # the [END_USER] task prompt before call #1
    head_tok, sys_tok = est(head) if head else 0.0, est(msgs[0]["content"])
    out, cur = [], None
    for k in range(len(turns)):
        if cur and cur["tok"] + pair[k] <= budget:
            cur["train"].append(k)
            cur["tok"] += pair[k]
            continue
        if cur:
            out.append(cur)
        back, c = [], 0.0
        for j in range(k - 1, 0, -1):  # most recent whole pairs before k (pair 0 holds the task prompt)
            if c + pair[j] > carry:
                break
            back.insert(0, j)
            c += pair[j]
        opts = [([], sys_tok)] if k == 0 else [(back, sys_tok + head_tok + c), ([], sys_tok + head_tok)]
        cur = next(({"carry": b, "train": [k], "tok": t + pair[k]} for b, t in opts if t + pair[k] <= budget), None)
    if cur:
        out.append(cur)
    recs = []
    for i, w in enumerate(out):
        m = [msgs[0]]
        for n, k in enumerate(w["carry"] + w["train"]):
            user = msgs[1 + 2 * k]["content"]
            m += [{"role": "user", "content": head + "\n\n" + user if n == 0 and k > 0 and head else user}, msgs[2 + 2 * k]]
        t = [{**turns[k], "k": k, "mask": True, "reason": "carried"} for k in w["carry"]] + [{**turns[k], "k": k} for k in w["train"]]
        recs.append({**conv, "task_run_id": f"{conv['task_run_id']}#w{i}", "source_run": conv["task_run_id"], "window": i,
                     "messages": m, "turns": t, "est_tokens": int(w["tok"]), "chars": sum(len(x["content"]) for x in m)})
    return recs


def h(*parts) -> int:
    return int(hashlib.sha256("|".join([SEED, *map(str, parts)]).encode()).hexdigest()[:16], 16)


def split_by_team(convs: list[dict], eval_frac: float) -> set[str]:
    """Teams sorted by seeded hash go to eval until it holds ~eval_frac of conversations.
    A team that would push eval past 1.5x target is skipped (stays in train)."""
    by_team = collections.Counter(c["team"] for c in convs)
    target = eval_frac * len(convs)
    eval_teams, n = set(), 0
    for team in sorted(by_team, key=lambda t: h("team", t)):
        if n >= target:
            break
        if n + by_team[team] > 1.5 * target:
            continue
        eval_teams.add(team)
        n += by_team[team]
    return eval_teams


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--archive", default=ARCHIVE)
    ap.add_argument("--out", default=None, help="default: dataset (spec) or dataset-<mode>")
    ap.add_argument("--mode", choices=("spec", "truncate", "windows"), default="spec",
                    help="spec: runs <= ~30k est. tokens, whole (Filter #1); truncate (A): every run, cut at "
                         "32,768 by tr.render; windows (B): every run split into windows with carry-over")
    ap.add_argument("--min-est", type=int, default=0, help="only runs with at least this many est. tokens (30001 = long runs)")
    ap.add_argument("--carry", type=int, default=CARRY_EST, help="windows mode: est. tokens of recent history carried")
    ap.add_argument("--shard-stride", type=int, default=8, help="use shards with index %% stride == 0 from every day")
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("--max-convs", type=int, default=2200, help="sample this many eligible runs")
    ap.add_argument("--eval-frac", type=float, default=0.10)
    args = ap.parse_args()

    days = sorted(d for d in os.listdir(args.archive) if os.path.exists(f"{args.archive}/{d}/manifest.json"))
    shards = [p for d in days for i, p in enumerate(sorted(glob.glob(f"{args.archive}/{d}/replay-*.jsonl.zst"))) if i % args.shard_stride == 0]
    print(f"{len(days)} complete days, {len(shards)} shards", file=sys.stderr)

    convs: dict[str, dict] = {}
    with ProcessPoolExecutor(args.workers) as pool:
        for i, batch in enumerate(pool.map(process_shard, shards, chunksize=4)):
            for c in batch:  # a run crossing midnight appears twice: keep the longer copy
                prev = convs.get(c["task_run_id"])
                if prev is None or len(c["turns"]) > len(prev["turns"]):
                    convs[c["task_run_id"]] = c
            if i % 200 == 0:
                print(f"  {i}/{len(shards)} shards, {len(convs)} runs", file=sys.stderr)
    all_convs = list(convs.values())
    # Literal <think> tags in a tool output read as reasoning to the Qwen template (thinking="off" refuses them).
    think_tagged = [c for c in all_convs if any(THINK_TAG.search(m["content"]) for m in c["messages"])]
    tagged_ids = {c["task_run_id"] for c in think_tagged}
    # Filter, sample and split whole runs before formatting, so every mode built from the same runs has the same split.
    max_est = MAX_EST_TOKENS if args.mode == "spec" else float("inf")
    eligible = [c for c in all_convs if args.min_est <= c["est_tokens"] <= max_est and c["task_run_id"] not in tagged_ids]
    eligible.sort(key=lambda c: h("conv", c["task_run_id"]))
    sample = eligible[: args.max_convs]
    eval_teams = split_by_team(sample, args.eval_frac)
    out = Path(args.out) if args.out else (OUT if args.mode == "spec" else OUT.with_name(f"dataset-{args.mode}"))
    out.mkdir(parents=True, exist_ok=True)
    counts = {}
    for name, keep in (("train", lambda c: c["team"] not in eval_teams), ("eval", lambda c: c["team"] in eval_teams)):
        runs = [c for c in sample if keep(c)]
        rows = [w for c in runs for w in windows(c, carry=args.carry)] if args.mode == "windows" else runs
        with open(out / f"{name}.jsonl", "w") as f:
            for c in rows:
                f.write(json.dumps(c, ensure_ascii=False) + "\n")
        counts[name] = {
            "runs": len(runs),
            "sequences": len(rows),
            "runs_without_windows": len(runs) - len({c.get("source_run", c["task_run_id"]) for c in rows}),  # task prompt alone too big
            "teams": len({c["team"] for c in rows}),
            "turns": sum(len(c["turns"]) for c in rows),
            "masked_turns": sum(t["mask"] for c in rows for t in c["turns"]),
            "est_tokens": sum(c["est_tokens"] for c in rows),
        }
    est = sorted(c["est_tokens"] for c in all_convs)
    meta = {
        "seed": SEED,
        "archive": args.archive,
        "days": [days[0], days[-1], len(days)],
        "shards_read": len(shards),
        "shard_stride": args.shard_stride,
        "runs_read": len(all_convs),
        "mode": args.mode,
        "min_est": args.min_est,
        "carry": args.carry if args.mode == "windows" else None,
        "runs_eligible": len(eligible),
        "runs_excluded_think_tags": len(think_tagged),
        "est_token_pctl_all_runs": {q: est[int(q * (len(est) - 1))] for q in (0.1, 0.25, 0.5, 0.75, 0.9)},
        "sampled": len(sample),
        "eval_teams": len(eval_teams),
        "splits": counts,
        "team_overlap": len({c["team"] for c in sample if c["team"] in eval_teams} & {c["team"] for c in sample if c["team"] not in eval_teams}),
        "system_prompt": SYSTEM_PROMPT,
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps({k: v for k, v in meta.items() if k != "system_prompt"}, indent=2))


if __name__ == "__main__":
    main()

"""Reading archived Signals runs (private replay archive, PostHog US, Nov 4 - Dec 1 2026).

The capture shortens old messages as a conversation grows: the same message appears in later generations'
inputs cut short with "…[truncated]". The full copy of message j is the longest one across all
generations whose input reaches j, and an assistant message's full text is the output of the generation
that produced it. full_messages() rebuilds the conversation from those copies.
"""
from __future__ import annotations

import copy
import json
import re
import subprocess
from collections.abc import Iterator

TRUNC_MARK = "…[truncated]"
TEAM_RE = re.compile(rb'"originating_team_id":\s*"?(\d+)')


def iter_shard(path: str, teams: set[str] | None = None) -> Iterator[dict]:
    """Rows of one shard; with teams, rows of other teams are skipped before JSON parsing."""
    raw = subprocess.run(["zstd", "-dc", "--", path], capture_output=True, check=True).stdout
    for line in raw.splitlines():
        if teams is not None:
            m = TEAM_RE.search(line)
            if not m or m.group(1).decode() not in teams:
                continue
        yield json.loads(line)


def generations(row: dict) -> list[dict]:
    return sorted((e for e in row["replay_events"] if e["event"] == "$ai_generation" and e.get("input")), key=lambda e: e["timestamp"])


def output_text(gen: dict) -> str | None:
    oc = gen.get("output_choices") or []
    c = oc[0].get("content") if oc else None
    if isinstance(c, list):
        c = "\n\n".join(b.get("text", "") for b in c if b.get("type") == "text")
    return c


def blocks(content) -> list[dict]:
    return [{"type": "text", "text": content}] if isinstance(content, str) else list(content or [])


def size(msg: dict) -> int:
    n = 0
    for b in blocks(msg.get("content")):
        if b.get("type") == "text":
            n += len(b.get("text") or "")
        elif b.get("type") == "tool_result":
            c = b.get("content")
            n += len(c) if isinstance(c, str) else sum(len(x.get("text") or "") for x in (c or []))
        elif b.get("type") == "tool_use":
            n += len(json.dumps(b.get("input")))
    return n


def has_trunc(msg: dict) -> bool:
    for b in blocks(msg.get("content")):
        if b.get("type") == "text" and TRUNC_MARK in (b.get("text") or ""):
            return True
        if b.get("type") == "tool_result":
            c = b.get("content")
            text = c if isinstance(c, str) else " ".join(x.get("text") or "" for x in (c or []))
            if TRUNC_MARK in text:
                return True
    return False


def full_messages(gens: list[dict]) -> list[dict]:
    """The longest input, every message replaced by its fullest copy; assistant text from outputs."""
    longest = max(gens, key=lambda g: len(g["input"]))["input"]
    full = [copy.deepcopy(m) for m in longest]
    for g in gens:
        for j, m in enumerate(g["input"][: len(full)]):
            if m.get("role") == full[j].get("role") and size(m) > size(full[j]):
                full[j] = copy.deepcopy(m)
    outs = {len(g["input"]): output_text(g) for g in gens}
    for j, m in enumerate(full):
        out = outs.get(j)
        if m["role"] != "assistant" or not out:
            continue
        texts = [b for b in blocks(m["content"]) if b.get("type") == "text"]
        if len(texts) == 1 and len(out) > len(texts[0].get("text") or "") and out[:40] == (texts[0].get("text") or "")[:40]:
            m["content"] = [dict(b, text=out) if b is texts[0] else b for b in blocks(m["content"])]
    return full


def outputs_by_len(gens: list[dict]) -> dict[int, str]:
    return {len(g["input"]): t for g in gens if (t := output_text(g)) is not None}


def system_text(msgs: list[dict]) -> str | None:
    for m in msgs:
        if m["role"] == "system":
            return "\n".join(b.get("text", "") for b in blocks(m["content"]) if b.get("type") == "text")
    return None


def opening(row: dict, full: list[dict]) -> tuple[str | None, list[dict] | None]:
    """(system prompt, first user message blocks): the router's input, from its fullest copy."""
    ri = (row.get("router_input") or {}).get("messages") or []
    cands = [ri, full]
    best_sys, best_user = None, None
    for msgs in cands:
        s = system_text(msgs)
        u = next((m for m in msgs if m["role"] == "user"), None)
        if s and (best_sys is None or len(s) > len(best_sys)):
            best_sys = s
        if u and (best_user is None or size(u) > size(best_user)):
            best_user = u
    return best_sys, (blocks(best_user["content"]) if best_user else None)

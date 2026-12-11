"""The agent harness around the world model: per-task tool list, harness-served tools, cache keys.

Harness-served tools return what the production harness returns without asking the simulator: ToolSearch
(tool_reference blocks, so the API loads deferred schemas exactly as in production), task_summary_update
(a fixed acknowledgement) and finish. Everything else is environment data and goes to the world model.
"""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

from common import HERE, canon, sha

MANIFEST = HERE / "tools_manifest" / "tools_v1.json"
TOOL_SEARCH = "ToolSearch"
TASK_SUMMARY = "mcp__posthog-code-tools__task_summary_update"
FINISH = "mcp__posthog-code-tools__finish"
SUMMARY_ACK = "Summary saved. Replace it when the goal or task state changes."
TOOL_LOADED = "Tool loaded."  # text the production harness adds after a ToolSearch result
DEFERRED_RE = re.compile(r"The following deferred tools are now available via ToolSearch\.[^\n]*\n((?:[^\n]+\n?)+)")
TAG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def load_manifest(path: Path = MANIFEST) -> dict:
    m = json.loads(path.read_text())
    m["_sha"] = sha(path.read_bytes())
    return m


def deferred_names(system_text: str) -> list[str]:
    """Names in the system prompt's deferred-tools list (one per line, until the first blank line)."""
    m = DEFERRED_RE.search(system_text)
    if not m:
        return []
    return [ln.strip() for ln in m.group(1).splitlines() if ln.strip() and " " not in ln.strip()]


def task_tools(manifest: dict, system_text: str) -> list[dict]:
    """Same list for every agent on a task: the core tools, then each deferred tool the prompt names."""
    tools = [copy.deepcopy(t) for t in manifest["core"]]
    core = {t["name"] for t in tools}
    for name in deferred_names(system_text):
        if name in core:
            continue
        d = manifest["deferred"].get(name) or {"description": f"Deferred tool {name}.", "input_schema": {"type": "object", "properties": {}}}
        tools.append({"name": name, "description": d["description"], "input_schema": copy.deepcopy(d["input_schema"]), "defer_loading": True})
    return tools


# ----------------------------------------------------------------------------- harness-served tools


def tool_search(inp: dict, tools: list[dict]) -> list[dict]:
    """ToolSearch result content: tool_reference blocks for deferred tools (select:A,B or keyword search)."""
    deferred = {t["name"]: t for t in tools if t.get("defer_loading")}
    q = str(inp.get("query", "")).strip()
    try:
        limit = max(1, int(inp.get("max_results") or 5))
    except (TypeError, ValueError):
        limit = 5
    if q.lower().startswith("select:"):
        names = [n.strip() for n in q[7:].split(",") if n.strip()]
        found = [n for n in names if n in deferred]
    else:
        words = [w for w in re.split(r"\s+", q.lower().lstrip("+")) if w]
        scored = []
        for name, t in deferred.items():
            hay = (name + " " + t.get("description", "")).lower()
            s = sum(w in hay for w in words) + sum(w in name.lower() for w in words)
            if s:
                scored.append((-s, name))
        found = [n for _, n in sorted(scored)[:limit]]
    if not found:
        return [{"type": "text", "text": "No matching deferred tools found"}]
    return [{"type": "tool_reference", "tool_name": n} for n in found]


def task_summary_update(inp: dict) -> tuple[str, bool]:
    summary, tags = inp.get("summary"), inp.get("tags")
    if not isinstance(summary, str) or not summary:
        return "summary: must be a non-empty string", True
    if len(summary) > 1500:
        return "summary: must be at most 1500 characters", True
    if tags is not None and (not isinstance(tags, list) or len(tags) > 10 or not all(isinstance(t, str) and len(t) <= 50 and TAG_RE.match(t) for t in tags)):
        return "tags: must be at most 10 lowercase kebab-case slugs", True
    return SUMMARY_ACK, False


def finish(inp: dict) -> tuple[str, bool, bool]:
    """-> (text, is_error, run_finished)."""
    status = inp.get("status") or "completed"
    if not inp.get("report"):
        return "The run is still open. A workflow step reads this run's report, so call `finish` again with your full final report in `report`.", False, False
    return f"Run marked {status}; shutting the sandbox down. Stop here.", False, True


def unknown_tool(name: str) -> str:
    return f"<tool_use_error>Error: No such tool available: {name}</tool_use_error>"


def serve(name: str, inp: dict, tools: list[dict]) -> dict | None:
    """Harness answer for a harness-served tool, else None (the world model answers)."""
    if name == TOOL_SEARCH:
        content = tool_search(inp, tools)
        loaded = any(b["type"] == "tool_reference" for b in content)
        return {"content": content, "is_error": False, "extra_text": TOOL_LOADED if loaded else None}
    if name == TASK_SUMMARY:
        text, err = task_summary_update(inp)
        return {"content": text, "is_error": err}
    if name == FINISH:
        text, err, done = finish(inp)
        return {"content": text, "is_error": err, "finished": done}
    return None


# ----------------------------------------------------------------------------- simulated tools

READ_ONLY_EXEC_VERBS = {"help", "tools", "search", "info", "schema"}
EXEC_READ_CALL = re.compile(r"(^query-|execute-sql|read-data-schema|-get$|-list$|-search$|-retrieve$|-events$)")
EXEC_WRITE_CALL = re.compile(r"(remember|forget|create|update|delete|emit|edit|write|switch|upsert|set-|-set$|archive|enable|disable)")
BASH_READ_HEADS = {
    "cat", "head", "tail", "grep", "rg", "ls", "find", "wc", "sed", "awk", "sort", "uniq", "cut", "tr", "jq", "echo",
    "printf", "pwd", "file", "stat", "tree", "diff", "basename", "dirname", "realpath", "nl", "less", "true",
}
BASH_GIT_READ = {"log", "show", "blame", "diff", "grep", "ls-files", "rev-parse", "status", "branch", "remote", "describe", "shortlog", "cat-file", "ls-tree", "config", "tag"}
BASH_GH_READ = {"view", "list", "search", "status", "diff", "checks", "api"}
BASH_WRITE_HINT = re.compile(r"(>\s*[^&\s]|>>|\btee\b|\brm\b|\bmv\b|\bcp\b|\bmkdir\b|\btouch\b|\bchmod\b|sed\s+-i|git\s+(commit|checkout|switch|reset|push|merge|rebase|stash|add|apply|cherry-pick)|gh\s+\S+\s+(create|edit|close|merge|comment))")
VOLATILE_ARGS = {"context", "description", "llm_model", "conversation_id"}


def _bash_read_only(cmd: str) -> bool:
    if BASH_WRITE_HINT.search(cmd.replace("2>/dev/null", "").replace("2>&1", "")):
        return False
    for seg in re.split(r"&&|\|\||;|\||\n", cmd):
        toks = seg.strip().split()
        if not toks or toks[0] in ("cd", "export") or re.match(r"^[A-Za-z_]+=", toks[0]):
            continue
        head = toks[0]
        if head == "git":
            sub = next((t for t in toks[1:] if not t.startswith("-")), "")
            if sub not in BASH_GIT_READ:
                return False
        elif head == "gh":
            if not any(t in BASH_GH_READ for t in toks[1:3]):
                return False
        elif head not in BASH_READ_HEADS:
            return False
    return True


def read_only(name: str, inp: dict) -> bool:
    """Calls whose answer must not depend on what the agent did before (safe to share within a task)."""
    if name in ("Read", "WebFetch", "WebSearch"):
        return True
    cmd = str(inp.get("command", "")) if isinstance(inp, dict) else ""
    if name == "Bash":
        return bool(cmd) and _bash_read_only(cmd)
    if name == "mcp__posthog__exec":
        toks = cmd.split()
        if not toks:
            return False
        if toks[0] in READ_ONLY_EXEC_VERBS:
            return True
        if toks[0] == "call":
            tool = next((t for t in toks[1:] if not t.startswith("--")), "")
            return bool(EXEC_READ_CALL.search(tool)) and not EXEC_WRITE_CALL.search(tool)
    return False


EXEC_CALL_JSON = re.compile(r"^(call(?:\s+--\S+)*\s+\S+)\s+(\{.*\})\s*$", re.S)


def normalize_command(name: str, cmd: str) -> str:
    """Spelling-insensitive form of a command: an exec call's JSON payload re-serialised canonically,
    then runs of whitespace collapsed, so `{"query":"x"}` and `{"query": "x"}` are one call."""
    cmd = cmd.strip()
    if name == "mcp__posthog__exec":
        m = EXEC_CALL_JSON.match(cmd)
        if m:
            try:
                cmd = m.group(1) + " " + canon(json.loads(m.group(2)))
            except json.JSONDecodeError:
                pass
    return re.sub(r"\s+", " ", cmd)


def cache_key(task_id: str, name: str, inp: dict, mutations: list[str]) -> str:
    """Same tool, same arguments (minus free-text intent fields, spelling-normalised), same writes so far
    -> same answer."""
    args = {k: v for k, v in inp.items() if k not in VOLATILE_ARGS} if isinstance(inp, dict) else inp
    if isinstance(args, dict) and isinstance(args.get("command"), str):
        args = dict(args, command=normalize_command(name, args["command"]))
    return sha(canon([task_id, name, args, sha(canon(mutations))]), 24)


def infer_is_error(name: str, text: str) -> bool:
    """The simulator emits text only; flag the error shapes the production harness flags."""
    t = text.lstrip()
    return t.startswith("<tool_use_error>") or (name == "Bash" and bool(re.match(r"Exit code \d+", t)))

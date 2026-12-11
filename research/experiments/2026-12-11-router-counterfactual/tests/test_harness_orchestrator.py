"""Harness tools, read-only classification, and the orchestrator stage machine (synthetic, no archive)."""
import json

import harness as H
import orchestrator as O

SYSTEM = ("# Environment\nThe following deferred tools are now available via ToolSearch. Their schemas are NOT loaded — calling them "
          "directly will fail with InputValidationError. Use ToolSearch with query \"select:<name>[,<name>...]\" to load tool schemas "
          "before calling them:\nWebFetch\nmcp__posthog__exec\nSomeNewTool\n\nThe following MCP servers ...")


def test_task_tools_defers_listed_tools_only():
    tools = H.task_tools(H.load_manifest(), SYSTEM)
    names = [t["name"] for t in tools]
    assert names[: len(H.load_manifest()["core"])] == [t["name"] for t in H.load_manifest()["core"]]
    deferred = {t["name"] for t in tools if t.get("defer_loading")}
    assert deferred == {"WebFetch", "mcp__posthog__exec", "SomeNewTool"}
    assert not any(t.get("defer_loading") for t in tools if t["name"] == H.TOOL_SEARCH)


def test_tool_search_select_and_keywords():
    tools = H.task_tools(H.load_manifest(), SYSTEM)
    assert H.tool_search({"query": "select:mcp__posthog__exec"}, tools) == [{"type": "tool_reference", "tool_name": "mcp__posthog__exec"}]
    assert H.tool_search({"query": "select:Nope"}, tools)[0]["type"] == "text"
    got = H.tool_search({"query": "posthog analytics", "max_results": 1}, tools)
    assert got == [{"type": "tool_reference", "tool_name": "mcp__posthog__exec"}]
    served = H.serve(H.TOOL_SEARCH, {"query": "select:WebFetch"}, tools)
    assert served["extra_text"] == H.TOOL_LOADED


def test_task_summary_and_finish():
    assert H.task_summary_update({"summary": "ok", "tags": ["bug-fix"]}) == (H.SUMMARY_ACK, False)
    assert H.task_summary_update({"summary": "x" * 1501})[1] is True
    assert H.task_summary_update({"summary": "ok", "tags": ["Bad Tag"]})[1] is True
    assert H.finish({"status": "completed", "report": "r"})[2] is True
    assert H.finish({"status": "completed"})[2] is False


def test_read_only_classification():
    ro = H.read_only
    assert ro("Bash", {"command": "cd /repo && grep -rn foo src | head -20"})
    assert ro("Bash", {"command": "git log --oneline -5 -- src/a.ts"})
    assert ro("Bash", {"command": "gh pr list -R a/b --state open"})
    assert not ro("Bash", {"command": "echo x > file.txt"})
    assert not ro("Bash", {"command": "git commit -m x"})
    assert not ro("Bash", {"command": "python script.py"})
    assert ro("mcp__posthog__exec", {"command": 'call execute-sql {"query": "SELECT 1"}'})
    assert ro("mcp__posthog__exec", {"command": "info scout-scratchpad-remember"})
    assert not ro("mcp__posthog__exec", {"command": 'call scout-scratchpad-remember {"key": "k"}'})
    assert ro("Read", {"file_path": "/a"})
    assert not ro("Write", {"file_path": "/a", "content": "x"})


def test_cache_key_ignores_intent_fields_but_not_writes():
    a = H.cache_key("t", "mcp__posthog__exec", {"command": "call execute-sql {}", "context": "why 1"}, [])
    b = H.cache_key("t", "mcp__posthog__exec", {"command": "call execute-sql {}", "context": "why 2", "llm_model": "m"}, [])
    c = H.cache_key("t", "mcp__posthog__exec", {"command": "call execute-sql {}"}, ["wrote something"])
    d = H.cache_key("u", "mcp__posthog__exec", {"command": "call execute-sql {}"}, [])
    assert a == b and a != c and a != d
    # the smoke's Opus and Sonnet spelled the same scratchpad search differently
    e = H.cache_key("t", "mcp__posthog__exec", {"command": 'call scout-scratchpad-search {"query":"BUC-3984"}'}, [])
    f = H.cache_key("t", "mcp__posthog__exec", {"command": 'call scout-scratchpad-search {"query": "BUC-3984"}', "context": "x"}, [])
    g = H.cache_key("t", "Bash", {"command": "grep -rn foo  src | head -5"}, [])
    h = H.cache_key("t", "Bash", {"command": " grep -rn foo src | head -5 "}, [])
    assert e == f and g == h


def test_extract_json_ported_behaviour():
    text = 'Here is a tool call {"a": 1}. Answer:\n```json\n{"previous_finding_correct": false, "finding": null}\n```'
    assert O.extract_json_from_text(text, "x", {"previous_finding_correct"})["previous_finding_correct"] is False
    try:
        O.extract_json_from_text('Answer: {"previous_finding_correct": false, "finding": {"a": ', "x", {"previous_finding_correct"})
        raise AssertionError("expected truncation")
    except O.TruncatedAgentOutputError:
        pass


def _plan(n=2, priority=True, verification=True):
    p = {"n_signals": n, "signals": {str(i): f"## Signal {i} of {n}\n\nsignal body {i}" for i in range(2, n + 1)}, "update": {},
         "opening_text": "OPENING", "actionability": f"You have investigated all {n} signal(s). Now assess: **is this report actionable?**\n...",
         "presentation": "Now write the final **report title and summary** based on ...", "team": "1", "day": "2026-11-10"}
    if priority:
        p["priority"] = f"Now assess the **priority** of this report based on your research across all {n} signal(s).\n..."
    if verification:
        p["verification"] = "As the final step, write the **verification plan** for this actionable report."
    return p


FINDING = json.dumps({"previous_finding_correct": False, "finding": {"signal_id": "s", "relevant_code_paths": [], "relevant_commit_hashes": {},
                                                                     "data_queried": "q", "verified": True}})


def _act(v):
    return json.dumps({"explanation": "e", "actionability": v, "already_addressed": False})


def test_orchestrator_actionable_path():
    o = O.Orchestrator(_plan())
    a = o.on_turn_end(FINDING)
    assert a["text"].startswith("## Signal 2 of 2")
    assert o.on_turn_end(FINDING)["text"].startswith("You have investigated all 2")
    assert o.on_turn_end(_act("immediately_actionable"))["text"].startswith("Now assess the **priority**")
    assert o.on_turn_end(json.dumps({"explanation": "e", "priority": "P1"}))["text"].startswith("Now write the final")
    assert o.on_turn_end(json.dumps({"title": "fix(a): b", "summary": "s"}))["text"].startswith("As the final step")
    assert o.on_turn_end(json.dumps({"current_state": "c", "outcome": "o"}))["action"] == "done"


def test_orchestrator_not_actionable_skips_priority_and_verification():
    o = O.Orchestrator(_plan(n=1))
    assert o.on_turn_end(FINDING)["text"].startswith("You have investigated all 1")
    assert o.on_turn_end(_act("not_actionable"))["text"].startswith("Now write the final")
    assert o.on_turn_end(json.dumps({"title": "t", "summary": "s"}))["action"] == "done"


def test_orchestrator_uses_bank_for_unreached_branch():
    bank = O.PromptBank([{"stage": "priority", "team": "9", "day": "2026-11-11", "n_signals": 3, "rerun": False, "source": "x",
                          "text": "Now assess the **priority** of this report based on your research across all 3 signal(s).\nbody"}])
    o = O.Orchestrator(_plan(n=1, priority=False, verification=False), bank)
    o.on_turn_end(FINDING)
    a = o.on_turn_end(_act("requires_human_input"))
    assert a["text"].startswith("Now assess the **priority** of this report based on your research across all 1 signal(s).")
    assert a["source"] == "bank:x"
    o.on_turn_end(json.dumps({"explanation": "e", "priority": "P3"}))
    assert o.on_turn_end(json.dumps({"title": "t", "summary": "s"}))["action"] == "done"  # no verification prompt anywhere: skipped


def test_orchestrator_retries_and_failures():
    o = O.Orchestrator(_plan(n=1))
    r = o.on_turn_end("prose only")
    assert r["kind"] == "retry" and r["text"] == O.RESEARCH_JSON_RETRY_PROMPT  # first turn: no error list
    assert o.on_turn_end("still prose")["reason"] == "invalid_json_exhausted"
    o = O.Orchestrator(_plan(n=1))
    o.on_turn_end(FINDING)
    r = o.on_turn_end(json.dumps({"explanation": "e", "actionability": "maybe", "already_addressed": False}))
    assert r["kind"] == "retry" and O.VALIDATION_SUFFIX in r["text"] and '"type": "enum"' in r["text"]
    o = O.Orchestrator(_plan(n=1))
    assert o.on_turn_end("")["kind"] == "nudge"
    assert o.on_turn_end(" ")["reason"] == "empty_turn"


def test_verification_retries_four_times_then_skips():
    o = O.Orchestrator(_plan(n=1))
    o.on_turn_end(FINDING)
    o.on_turn_end(_act("immediately_actionable"))
    o.on_turn_end(json.dumps({"explanation": "e", "priority": "P2"}))
    o.on_turn_end(json.dumps({"title": "t", "summary": "s"}))
    bad = json.dumps({"current_state": "c", "outcome": "o", "checks": [{"config": {"probe_hints": list("abcdef")}}]})
    for _ in range(4):
        r = o.on_turn_end(bad)
        assert r["kind"] == "retry" and r["text"].startswith(O.VERIFICATION_RETRY_PROMPT) and "probe_hints" in r["text"]
    assert o.on_turn_end(bad)["action"] == "done"  # production keeps the report without the plan


def test_splice_repairs_a_cut_prompt():
    full = "Now write the final **report title and summary** across all 2 signal(s).\n" + "\n".join(f"rule {i}: keep it specific" for i in range(400))
    bank = O.PromptBank([{"stage": "presentation", "team": "1", "day": "2026-11-12", "n_signals": 2, "rerun": False, "source": "s", "text": full}])
    cut = full[:5000] + O.TRUNC_MARK
    fixed = bank.splice("presentation", cut, 2, "1", "2026-11-10")
    assert fixed["text"] == full and fixed["head_chars"] == 5000

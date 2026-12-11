"""Rollout engine with scripted agents and a fake simulator, the judge pipeline with canned replies, dataset
export, splits and the estimator. No network, no spend."""
import asyncio
import copy
import json

import pytest

import agents as A
import astra as J
import common as C
import dataset as D
import estimate_costs as E
import harness as H
import orchestrator as O
import rollout as R
import world_model as W

SYSTEM = ("You are an agent.\nThe following deferred tools are now available via ToolSearch. Their schemas are NOT loaded.\n"
          "mcp__posthog__exec\n\n")
FINDING = {"previous_finding_correct": False, "finding": {"signal_id": "s", "relevant_code_paths": [], "relevant_commit_hashes": {},
                                                         "data_queried": "q", "verified": True}}


def make_task(tid="t1", team="7", rank=0, control=True, n=1):
    plan = {"n_signals": n, "signals": {str(i): f"## Signal {i} of {n}\n\nbody" for i in range(2, n + 1)}, "update": {},
            "opening_text": "Investigate signal 1/1", "team": team, "day": "2026-11-10",
            "actionability": f"You have investigated all {n} signal(s). Now assess: **is this report actionable?**\nx",
            "presentation": "Now write the final **report title and summary** based on your research across all 1 signal(s).",
            "priority": "Now assess the **priority** of this report based on your research across all 1 signal(s).",
            "verification": "As the final step, write the **verification plan** for this actionable report."}
    return {"task_id": tid, "group_id": team, "rank": rank, "control": control, "archive": {"task_run_id": tid, "day": "2026-11-10"},
            "system": SYSTEM, "opening": [{"type": "text", "text": "<system-reminder>ctx</system-reminder>"}, {"type": "text", "text": "Investigate signal 1/1"}],
            "plan": plan, "profile": {"n_signals": n, "n_tool_calls": 10, "n_bash": 4, "has_bash": True, "labels": {}, "est_tokens": 1000},
            "production": {"cost_usd": 1.0, "n_model_calls": 12, "models": ["claude-opus-5.5"], "actionability": "not_actionable"}}


def cfg_for(tmp_path, **agents):
    cfg = C.load_config()
    cfg["runtime"] = str(tmp_path)
    cfg["agents"] = dict(cfg["agents"], **agents)
    cfg["world_model"] = dict(cfg["world_model"], batch_wait_s=0.0)
    return cfg


def answer(stage_text):
    stage, _ = O.detect(stage_text)
    return {"actionability": {"explanation": "e", "actionability": "requires_human_input", "already_addressed": False},
            "priority": {"explanation": "e", "priority": "P2"}, "presentation": {"title": "fix(a): b", "summary": "s"},
            "verification": {"current_state": "c", "outcome": "o"}}.get(stage, FINDING)


def last_stage_text(messages):
    for m in reversed(messages):
        if m["role"] == "user" and not any(b.get("type") == "tool_result" for b in m["content"]):
            return " ".join(b.get("text", "") for b in m["content"] if b.get("type") == "text")
    return ""


def script_parallel(messages):
    """First turn: ToolSearch + two parallel Bash calls; then an exec call; then answers every stage."""
    n_assist = sum(m["role"] == "assistant" for m in messages)
    if n_assist == 0:
        return ([{"type": "thinking", "thinking": "", "signature": "sig0"},
                 {"type": "tool_use", "id": "tu1", "name": "ToolSearch", "input": {"query": "select:mcp__posthog__exec"}},
                 {"type": "tool_use", "id": "tu2", "name": "Bash", "input": {"command": "grep -rn foo src"}},
                 {"type": "tool_use", "id": "tu3", "name": "Bash", "input": {"command": "git log -3"}}], "tool_use")
    if n_assist == 1:
        return ([{"type": "text", "text": "Checking data."}, {"type": "tool_use", "id": "tu4", "name": "mcp__posthog__exec",
                 "input": {"command": "call execute-sql {\"query\": \"SELECT 1\"}", "context": "count", "llm_model": "claude-x"}}], "tool_use")
    return ([{"type": "text", "text": "```json\n" + json.dumps(answer(last_stage_text(messages))) + "\n```"}], "end_turn")


def run_rollouts(cfg, rd, tasks, scripts, backend=None, arms=("opus", "sonnet")):
    ledger = C.Ledger(rd / "ledger.json", cfg["budget"])

    async def go():
        backend_ = backend or W.FakeBackend()
        deps = {"agents": {a: A.FakeAgent(a, scripts[a]) for a in arms}, "world_model": W.WorldModel(cfg, backend_, ledger),
                "ledger": ledger, "bank": None, "agent_sem": asyncio.Semaphore(4), "weights": "fake", "manifest": H.load_manifest(),
                "rollout_dir": rd / "rollouts"}
        (rd / "rollouts").mkdir(exist_ok=True)
        out = await R.run_all(cfg, tasks, list(arms), deps, log=lambda s: None)
        await deps["world_model"].close()
        return out, backend_

    return asyncio.run(go())


def test_rollout_completes_with_parallel_calls_cache_and_harness(tmp_path):
    cfg = cfg_for(tmp_path)
    task = make_task()
    seen = []
    backend = W.FakeBackend(fn=lambda msgs: (seen.append(msgs), f"out {C.sha(msgs[-1]['content'], 8)}")[1])
    summary, _ = run_rollouts(cfg, tmp_path, [task], {"opus": script_parallel, "sonnet": script_parallel}, backend=backend)
    assert {s["termination"] for s in summary} == {"completed"}
    ev = C.read_jsonl(tmp_path / "rollouts" / "t1.opus.r0.jsonl")
    tools = [e for e in ev if e["type"] == "tool"]
    assert [t["source"] for t in tools[:1]] == ["harness"]
    assert tools[0]["content"] == [{"type": "tool_reference", "tool_name": "mcp__posthog__exec"}]
    # rebuild the history and check the first tool-result message layout
    r = R.Rollout(cfg, task, "opus", 0, {"agents": {"opus": None}, "world_model": None, "cache": None, "ledger": None, "agent_sem": None,
                                         "weights": "fake", "manifest": H.load_manifest(), "bank": None, "rollout_dir": tmp_path / "rollouts"})
    r.restore()
    flush_user = r.history[2]
    assert [b["type"] for b in flush_user["content"]] == ["tool_result", "tool_result", "tool_result", "text"]
    assert flush_user["content"][-1]["text"] == H.TOOL_LOADED
    assert r.history[1]["content"][0] == {"type": "thinking", "thinking": "", "signature": "sig0"}  # thinking kept verbatim
    # Sonnet's identical read-only calls were served from Opus's answers (or vice versa)
    s_ev = C.read_jsonl(tmp_path / "rollouts" / "t1.sonnet.r0.jsonl")
    sources = sorted(e["source"] for e in tools + [e for e in s_ev if e["type"] == "tool"] if e["name"] != "ToolSearch")
    assert sources.count("cache") == 3 and sources.count("sim") == 3
    # the simulator never saw the calling model's name, and every prompt is in the training format
    assert seen and all("claude-x" not in json.dumps(m) for m in seen)
    assert all(m[0]["content"] == W.B.SYSTEM_PROMPT and m[-1]["role"] == "user" for m in seen)


def test_simulator_view_strips_model_names_and_parallel_prefix():
    hist = [{"role": "user", "content": [{"type": "text", "text": "task"}]},
            {"role": "assistant", "content": [{"type": "text", "text": "plan"},
                                              {"type": "tool_use", "id": "a", "name": "Bash", "input": {"command": "ls"}},
                                              {"type": "tool_use", "id": "b", "name": "mcp__posthog__exec", "input": {"command": "tools", "llm_model": "claude-sonnet-5-5"}},
                                              {"type": "tool_use", "id": "c", "name": "Bash", "input": {"command": "pwd"}}]}]
    partial = [{"type": "tool_result", "tool_use_id": "a", "content": "src\n"}]
    conv = W.sim_conv(W.archive_view(hist, partial, "b", strip_args=["llm_model"]))
    users = [m["content"] for m in conv["messages"] if m["role"] == "user"]
    assert len(conv["turns"]) == 2 and "claude-sonnet" not in json.dumps(conv["messages"])
    assert users[0].startswith("[END_USER]\ntask\n\n[AGENT_MESSAGE]\nplan\n\n[AGENT_TOOL_CALL name=Bash]")
    assert conv["messages"][2]["content"] == "src"


def test_termination_reasons(tmp_path):
    cfg = cfg_for(tmp_path, max_model_calls=3)

    def loop(messages):  # never answers: hits max_calls
        return [{"type": "tool_use", "id": f"x{len(messages)}", "name": "Bash", "input": {"command": f"ls {len(messages)}"}}], "tool_use"

    def refuse(messages):
        return [{"type": "text", "text": ""}], "refusal"

    def prose(messages):
        return [{"type": "text", "text": "no json here"}], "end_turn"

    def boom(messages):
        return A.AgentError("http_400: bad", False), None

    tasks = [make_task("a", rank=0), make_task("b", rank=1), make_task("c", rank=2), make_task("d", rank=3)]
    for t, script, want in zip(tasks, (loop, refuse, prose, boom), ("max_calls", "refusal", "invalid_json_exhausted", "api_error")):
        summary, _ = run_rollouts(cfg, tmp_path, [t], {"opus": script}, arms=("opus",))
        assert summary[0]["termination"] == want, (t["task_id"], summary)


def test_resume_after_kill_rebuilds_identical_history(tmp_path):
    cfg = cfg_for(tmp_path)
    task = make_task(control=False)
    ref_dir = tmp_path / "ref"
    ref_dir.mkdir()
    run_rollouts(cfg, ref_dir, [task], {"opus": script_parallel}, arms=("opus",))
    full = C.read_jsonl(ref_dir / "rollouts" / "t1.opus.r0.jsonl")
    # simulate a kill: keep the log up to the middle of the first tool batch, then resume
    cut = next(i for i, e in enumerate(full) if e["type"] == "tool") + 1
    kill_dir = tmp_path / "kill"
    (kill_dir / "rollouts").mkdir(parents=True)
    C.write_jsonl(kill_dir / "rollouts" / "t1.opus.r0.jsonl", full[:cut])
    summary, _ = run_rollouts(cfg, kill_dir, [task], {"opus": script_parallel}, arms=("opus",))
    assert summary[0]["termination"] == "completed"
    resumed = C.read_jsonl(kill_dir / "rollouts" / "t1.opus.r0.jsonl")
    strip = lambda evs: [{k: v for k, v in e.items() if k not in ("ts", "sim", "latency", "id", "totals")} for e in evs]  # noqa: E731
    assert strip(resumed) == strip(full)


def test_sim_overflow_and_failure(tmp_path):
    cfg = cfg_for(tmp_path)
    cfg["world_model"]["max_seq"] = 1200  # every prompt too long even after shrinking the carry
    summary, _ = run_rollouts(cfg, tmp_path, [make_task(control=False)], {"opus": script_parallel}, arms=("opus",))
    ev = C.read_jsonl(tmp_path / "rollouts" / "t1.opus.r0.jsonl")
    sims = [e for e in ev if e["type"] == "tool" and e["name"] == "Bash"]
    assert sims and all(e["sim"]["overflow"] and e["is_error"] for e in sims)


def test_budget_notice_texts():
    t = R.budget_text("warn", 5.054, 10)
    assert t.startswith("Budget notice: this run has used about $5.05 of its $10.00 model budget. Wrap up now.")
    assert R.budget_text("critical", 7.2, 10).startswith("Budget critical: this run has used about $7.20")


# ----------------------------------------------------------------------------- judge, dataset, estimator


def test_scrub_and_view_numbering(tmp_path):
    assert J.scrub("I am Claude Opus 5.5 (claude-sonnet-5-5) and sonnet") == "I am [model] ([model]) and [model]"
    cfg = cfg_for(tmp_path)
    run_rollouts(cfg, tmp_path, [make_task(control=False)], {"opus": script_parallel}, arms=("opus",))
    ev = C.read_jsonl(tmp_path / "rollouts" / "t1.opus.r0.jsonl")
    text, steps = J.view(ev, make_task(), cfg["judge"])
    assert "[S1]" in text and "CALL ToolSearch" in text and "(tool loaded: mcp__posthog__exec)" in text
    assert all(ev[i]["type"] in ("agent", "tool", "user", "notice") for i in steps.values())


def test_schema_checks():
    good = {"dimensions": {d: {"score": 1, "notes": ""} for d in J.DIMENSIONS}, "validity_score": 0.9, "verdict": "valid", "issues": [],
            "first_critical_failure": None}
    assert J.check_validity(good) == []
    bad = copy.deepcopy(good) | {"verdict": "invalid"}
    assert "first_critical_failure: required when verdict is invalid" in J.check_validity(bad)
    assert J.check_compare({"quality_a": 11, "quality_b": 2, "preferred": "A", "confidence": 0.5, "comparable": True, "justification": ""})
    assert J.check_pair({"compatible": True, "compatibility_score": 0.5, "conflicts": []}) == []


def test_pair_order_is_random_and_balanced():
    cfg = C.load_config()
    tasks = [make_task(f"t{i}", rank=i) for i in range(200)]
    ro = {f"t{i}.{a}.r0": [] for i in range(200) for a in ("opus", "sonnet")}
    pairs = J.pairs_for(cfg, tasks, ro)
    opus_first = sum(p["A"].endswith(".opus.r0") for p in pairs)
    assert len(pairs) == 200 and 70 < opus_first < 130


def test_judge_repair_turn_and_dataset_export(tmp_path):
    cfg = cfg_for(tmp_path)
    tasks = [make_task("t1", team="1", rank=0), make_task("t2", team="2", rank=1, control=False)]
    rd = tmp_path
    C.write_jsonl(rd / "tasks.jsonl", tasks)
    run_rollouts(cfg, rd, tasks, {"opus": script_parallel, "sonnet": script_parallel, "opus_b": script_parallel}, arms=("opus", "sonnet", "opus_b"))
    state = {"broke": False}

    def flaky(messages):  # the first validity reply breaks the schema; the repair turn fixes it
        if messages[0]["content"].startswith("You audit") and len(messages) == 2 and not state["broke"]:
            state["broke"] = True
            return '{"verdict": "valid"}'
        return J.fake_judge(messages)

    judge = J.Judge(cfg, C.Ledger(rd / "ledger.json", cfg["budget"]), fake=flaky)
    asyncio.run(J.run(cfg, rd, ["validity", "pair", "compare", "retest"], judge, log=lambda s: None))
    vfiles = sorted((rd / "judgments" / "validity").glob("*.json"))
    assert len(vfiles) == 5
    recs = [json.loads(p.read_text()) for p in vfiles]
    assert any(len(r["raw"]) == 2 and r["parsed"] for r in recs)
    rows = D.build(cfg, D.load(rd))
    main = [r for r in rows if r["kind"] == "main"]
    assert len(main) == 2 and sum(r["kind"] == "control" for r in rows) == 1
    for r in main:
        c = r["comparison"]
        assert r["delta_R"] == pytest.approx(c["quality_opus"] - c["quality_sonnet"])
        assert r["delta_C"] == pytest.approx(r["opus"]["agent_cost_usd"] - r["sonnet"]["agent_cost_usd"])
        assert r["simulation_only"] and r["accepted"]
        # canned judge always prefers A: unblinding maps it to whichever arm was shown first
        assert c["preferred"] == ("opus" if c["order"] == "opus_first" else "sonnet")


def test_splits_grouped_by_team():
    cfg = C.load_config()
    teams = {str(i): (i % 5) + 1 for i in range(61)}
    s = D.assign_splits(cfg, teams)
    assert set(s) == set(teams)
    share = {k: sum(teams[t] for t in teams if s[t] == k) / sum(teams.values()) for k in cfg["splits"]}
    for k, v in cfg["splits"].items():
        assert abs(share[k] - v) < 0.06
    assert s == D.assign_splits(cfg, teams)  # deterministic


def test_estimator_against_production_baseline():
    cfg = C.load_config()
    tasks = [make_task(f"t{i}", rank=i) for i in range(100)]
    est = E.estimate(cfg, tasks, 20, 20)
    mid = est["mid"]
    assert mid["opus_usd"] == pytest.approx(120.0)  # 100 tasks + 20 control at $1.00 production cost each
    assert mid["sonnet_usd"] == pytest.approx(100 * 1.15 * 0.5)
    assert est["low"]["total_usd"] < mid["total_usd"] < est["high"]["total_usd"]


def test_ledger_caps(tmp_path):
    led = C.Ledger(tmp_path / "l.json", {"agents_usd": 5, "simulator_usd": 1, "judge_usd": 1, "total_usd": 6})
    led.add("agents", 4.5)
    assert led.remaining("agents") == pytest.approx(0.5)
    with pytest.raises(C.BudgetExceeded):
        led.require("agents", 1.0)
    assert C.Ledger(tmp_path / "l.json", {"agents_usd": 5, "simulator_usd": 1, "judge_usd": 1, "total_usd": 6}).spent["agents"] == 4.5


def test_acceptance_keeps_agent_failures_and_rejects_censored_pairs():
    cfg = C.load_config()
    task = make_task("t1", rank=0, control=False)

    def events(arm, termination):
        return [{"type": "start", "rollout_id": f"t1.{arm}.r0", "task_id": "t1", "arm": arm, "weights": "w"},
                {"type": "agent", "i": 0, "content": [], "usage": {}, "cost": 0.5 if arm == "opus" else 0.2, "latency": 1.0},
                {"type": "end", "termination": termination, "totals": {}, "answers": {}}]

    def judged(order_opus_first=True):
        v = {"parsed": {"verdict": "valid", "validity_score": 0.9, "issues": [], "first_critical_failure": None}}
        cmp = {"A": "t1.opus.r0" if order_opus_first else "t1.sonnet.r0", "B": "t1.sonnet.r0" if order_opus_first else "t1.opus.r0",
               "parsed": {"quality_a": 7, "quality_b": 3, "preferred": "A", "confidence": 0.8, "comparable": True, "justification": ""}}
        return {"validity": {"t1.opus.r0": v, "t1.sonnet.r0": v}, "pair": {"t1.opus-sonnet.r0": {"parsed": {"compatible": True, "compatibility_score": 0.9}}},
                "compare": {"t1.opus-sonnet.r0": cmp}, "retest": {}}

    for sonnet_end, accepted in (("agent_finished", True), ("invalid_json_exhausted", True), ("sim_error", False), ("max_calls", False)):
        data = {"tasks": {"t1": task}, "rollouts": {"t1.opus.r0": events("opus", "completed"), "t1.sonnet.r0": events("sonnet", sonnet_end)},
                "judgments": judged()}
        (row,) = D.build(cfg, data)
        assert row["accepted"] is accepted, (sonnet_end, row["rejection_reasons"])
        assert row["delta_R"] == 4 and row["delta_C"] == pytest.approx(0.3)

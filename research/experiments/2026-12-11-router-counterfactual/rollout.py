"""Phase 2: closed-loop rollouts of the candidate agents against the frozen world model.

One rollout = one agent on one task: the router's input as the opening, the Signals orchestrator replica
for every later stage, the world model for every environment tool call (no real tool or command is ever
executed), the production harness's own answers for harness tools. No teacher forcing: each agent only
ever sees its own history. Every step is appended to rollouts/<rollout_id>.jsonl before the next one
starts, so a killed job resumes by replaying the log (the history is rebuilt byte for byte).

Termination: completed | max_calls | timeout | refusal | max_tokens | api_error | invalid_json_exhausted |
empty_turn | missing_prompt | agent_finished | budget | budget_cap | sim_error.

Usage:
  python rollout.py --run RUN [--limit N | --task-ids a,b] [--arms opus,sonnet] [--fake]
Run long jobs under systemd (agent-session restarts kill children):
  systemd-run --unit router-cf-RUN --working-directory=$PWD <venv>/python rollout.py --run RUN
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

import common as C  # first: puts the simulator experiment on sys.path
import harness as H
import orchestrator as O
import world_model as W

PRODUCTION_BUDGET = {"cap_usd": 10.0, "warn": 0.5, "critical": 0.7, "stop": 0.9}  # posthog budget-guard.ts
CRITICAL_BLOCKED = {"Agent", "WebFetch", "WebSearch", "Skill"}


def usd(x: float) -> str:
    return f"${x:.2f}"


def budget_text(stage: str, spent: float, cap: float) -> str:
    pr = ("If the user asked you to open or update a pull request, commit what is on disk with the "
          "git_signed_commit tool and do that first. ")
    if stage == "critical":
        return (f"Budget critical: this run has used about {usd(spent)} of its {usd(cap)} model budget. "
                "The gateway will refuse further calls very soon. Stop new work now. " + pr +
                "Then end your turn with your result so far: what is done, what is not, and what you found. "
                "Do not start subagents or workflows, and do not read or run anything else.")
    return (f"Budget notice: this run has used about {usd(spent)} of its {usd(cap)} model budget. "
            "Wrap up now. Finish the step you are on, then give your result with what you have. " + pr +
            "Skip further exploration, optional checks, and parallel subagents.")


class TaskCache:
    """Consistency cache shared by the rollouts of one task: one simulated answer per read-only call."""

    def __init__(self):
        self.entries: dict[str, asyncio.Future] = {}
        self.origin: dict[str, str] = {}

    async def get(self, key: str, rollout_id: str, compute):
        fut = self.entries.get(key)
        if fut is not None:
            res = await asyncio.shield(fut)
            return res, True, self.origin[key]
        fut = asyncio.get_running_loop().create_future()
        self.entries[key], self.origin[key] = fut, rollout_id
        try:
            res = await compute()
        except asyncio.CancelledError:
            self.entries.pop(key, None)
            fut.cancel()
            raise
        except Exception as e:
            self.entries.pop(key, None)
            fut.set_exception(e)
            fut.exception()  # waiters get it; mark it retrieved
            raise
        if res.get("overflow"):
            self.entries.pop(key, None)
        fut.set_result(res)
        return res, False, rollout_id

    def seed(self, key: str, rollout_id: str, res: dict) -> None:
        """Resume: answers already in the logs are cached again before any rollout continues."""
        if key not in self.entries:
            fut = asyncio.get_running_loop().create_future()
            fut.set_result(res)
            self.entries[key], self.origin[key] = fut, rollout_id


class Rollout:
    def __init__(self, cfg: dict, task: dict, arm: str, rep: int, deps: dict):
        self.cfg, self.task, self.arm, self.rep = cfg, task, arm, rep
        self.id = f"{task['task_id']}.{arm}.r{rep}"
        self.log_path = Path(deps["rollout_dir"]) / f"{self.id}.jsonl"
        self.agent, self.wm, self.cache = deps["agents"][arm], deps["world_model"], deps["cache"]
        self.ledger, self.sem = deps["ledger"], deps["agent_sem"]
        self.weights, self.manifest = deps["weights"], deps["manifest"]
        self.tools = H.task_tools(self.manifest, task["system"])
        self.tool_names = {t["name"] for t in self.tools}
        self.orch = O.Orchestrator(task["plan"], deps["bank"])
        self.history: list[dict] = [{"role": "user", "content": [{"type": "text", "text": b["text"]} for b in task["opening"] if b.get("type") == "text"]}]
        self.results: dict[str, dict] = {}  # tool_use_id -> result for the current assistant message
        self.extras: list[str] = []  # text blocks to send after the current tool results
        self.mutations: list[str] = []
        self.n_calls = 0
        self.cost = 0.0
        self.active_s = 0.0
        self.finished = False
        self.notices: set[str] = set()
        self.pending_notice: str | None = None
        self.termination: str | None = None
        self.detail = None
        self.counts = {"tool_calls": 0, "sim": 0, "cache_hit": 0, "harness": 0, "error": 0, "overflow": 0, "sim_cost": 0.0}
        a = cfg["agents"]
        self.max_calls, self.max_active = a["max_model_calls"], a["max_active_s"]
        self.guard = dict(PRODUCTION_BUDGET, **a.get("production_budget_guard", {}))

    # ------------------------------------------------------------------ log

    def _log(self, ev: dict) -> None:
        C.append_jsonl(self.log_path, ev)

    def restore(self) -> bool:
        """Rebuild state from the log. Returns True if the log already holds a finished rollout."""
        events = C.read_jsonl(self.log_path)
        if not events:
            self._log({"type": "start", "rollout_id": self.id, "task_id": self.task["task_id"], "arm": self.arm, "rep": self.rep,
                       "model": getattr(self.agent, "model", None), "effort": self.cfg["agents"]["arms"][self.arm]["effort"],
                       "config_hash": self.cfg["_hash"], "weights": self.weights, "tools_sha": self.manifest["_sha"], "ts": time.time()})
            return False
        start = events[0]
        if start.get("weights") != self.weights or start.get("tools_sha") != self.manifest["_sha"]:
            raise SystemExit(f"{self.id}: log was written with other weights or tools; use a new run id")
        for ev in events[1:]:
            t = ev["type"]
            if t == "agent":
                self.history.append({"role": "assistant", "content": ev["content"]})
                self.n_calls += 1
                self.cost += ev["cost"]
                self.active_s += ev["latency"]
            elif t == "tool":
                self.results[ev["tool_use_id"]] = ev
                self._count(ev)
                if ev.get("mutation"):
                    self.mutations.append(ev["mutation"])
                if ev.get("finished"):
                    self.finished = True
                if ev.get("extra_text"):
                    self.extras.append(ev["extra_text"])
            elif t == "notice":
                self.notices.add(ev["stage"])
                if ev.get("delivery") == "tool_results":
                    self.extras.append(ev["text"])
                else:
                    self.pending_notice = ev["text"]
            elif t == "flush":
                self._flush(log=False)
            elif t == "user":
                act = self.orch.on_turn_end(self._answer())
                if act.get("text") != ev["orch_text"]:
                    raise SystemExit(f"{self.id}: orchestrator replay diverged from the log (config or plan changed)")
                self.history.append({"role": "user", "content": [{"type": "text", "text": ev["text"]}]})
                self.pending_notice = None
            elif t == "end":
                self.termination, self.detail = ev["termination"], ev.get("detail")
        return self.termination is not None

    # ------------------------------------------------------------------ helpers

    def _count(self, ev: dict) -> None:
        self.counts["tool_calls"] += 1
        src = ev.get("source")
        if src == "sim":
            self.counts["sim"] += 1
        elif src == "cache":
            self.counts["cache_hit"] += 1
        elif src == "harness":
            self.counts["harness"] += 1
        else:
            self.counts["error"] += 1
        if (ev.get("sim") or {}).get("overflow"):
            self.counts["overflow"] += 1
        self.counts["sim_cost"] += (ev.get("sim") or {}).get("cost_usd", 0.0) if src == "sim" else 0.0
        self.active_s += (ev.get("sim") or {}).get("latency", 0.0) if src == "sim" else 0.0

    def _answer(self) -> str:
        return O.assistant_text(self.history[-1])

    def _pending_uses(self) -> list[dict]:
        last = self.history[-1]
        return [b for b in last["content"] if b.get("type") == "tool_use" and b["id"] not in self.results]

    def _flush(self, log: bool = True) -> None:
        last = self.history[-1]
        content = []
        for b in last["content"]:
            if b.get("type") == "tool_use":
                r = self.results[b["id"]]
                block = {"type": "tool_result", "tool_use_id": b["id"], "content": r["content"]}
                if r.get("is_error"):
                    block["is_error"] = True
                content.append(block)
        content += [{"type": "text", "text": t} for t in self.extras]
        self.history.append({"role": "user", "content": content})
        self.results, self.extras = {}, []
        if log:
            self._log({"type": "flush"})

    def _end(self, reason: str, detail=None) -> None:
        self.termination, self.detail = reason, detail
        self._log({"type": "end", "termination": reason, "detail": detail, "totals": self.totals(), "answers": self.orch.answers,
                   "actionability": self.orch.actionability, "orchestrator_events": self.orch.events, "ts": time.time()})

    def totals(self) -> dict:
        return {"agent_calls": self.n_calls, "agent_cost_usd": round(self.cost, 6), "active_s": round(self.active_s, 2),
                **{k: (round(v, 6) if isinstance(v, float) else v) for k, v in self.counts.items()}, "stage": self.orch.key,
                "orchestrator_done": self.orch.done}

    def _guard_stage(self) -> str | None:
        r = self.cost / self.guard["cap_usd"]
        return "stop" if r >= self.guard["stop"] else "critical" if r >= self.guard["critical"] else "warn" if r >= self.guard["warn"] else None

    # ------------------------------------------------------------------ tools

    async def _resolve(self, b: dict) -> dict:
        name, inp = b["name"], b.get("input") or {}
        ev = {"type": "tool", "i": self.n_calls, "tool_use_id": b["id"], "name": name, "input": inp}
        if name not in self.tool_names:
            return ev | {"source": "error", "content": H.unknown_tool(name), "is_error": True}
        stage = self._guard_stage()
        if stage == "stop" or (stage == "critical" and name in CRITICAL_BLOCKED):
            why = ("so no more tools can run. End your turn now with a short summary of your result." if stage == "stop"
                   else "so no new subagents, workflows, or web lookups can start. Finish with the result you have.")
            return ev | {"source": "budget", "is_error": True,
                         "content": f"This run has used about {usd(self.cost)} of its {usd(self.guard['cap_usd'])} model budget, {why}"}
        wm = self.cfg["world_model"]
        served = H.serve(name, inp, self.tools) if (wm["deterministic_tools"] or name == H.TOOL_SEARCH) else None
        if served:
            return ev | {"source": "harness", **served}
        ro = H.read_only(name, inp)
        key = H.cache_key(self.task["task_id"], name, inp, self.mutations) if (wm["consistency_cache"] and ro) else None
        partial = [{"type": "tool_result", "tool_use_id": k, "content": r["content"], **({"is_error": True} if r.get("is_error") else {})}
                   for k, r in self.results.items()]
        compute = lambda: self.wm.simulate(self.history, partial, b["id"])  # noqa: E731
        try:
            if key:
                res, hit, origin = await self.cache.get(key, self.id, compute)
            else:
                res, hit, origin = await compute(), False, self.id
        except W.SimulatorError as e:
            raise RuntimeError(f"sim_error: {e}") from e
        mutation = None if ro else C.canon([name, {k: v for k, v in inp.items() if k not in H.VOLATILE_ARGS}])
        if res.get("overflow"):
            text, err = "Error: the tool produced no output.", True
        else:
            text, err = res["text"], H.infer_is_error(name, res["text"])
        sim = {k: res.get(k) for k in ("window", "carried", "prompt_hash", "prompt_tokens", "finish", "latency", "batch", "cost_usd", "overflow")}
        return ev | {"source": "cache" if hit else "sim", "content": text, "is_error": err, "read_only": ro, "cache_key": key,
                     "cache_origin": origin if hit else None, "mutation": mutation, "sim": sim}

    async def _tools(self) -> None:
        for b in self._pending_uses():
            ev = await self._resolve(b)
            self._log(ev)
            self.results[b["id"]] = ev
            self._count(ev)
            if ev.get("mutation"):
                self.mutations.append(ev["mutation"])
            if ev.get("finished"):
                self.finished = True
            if ev.get("extra_text"):
                self.extras.append(ev["extra_text"])
        stage = self._guard_stage()
        if stage in ("warn", "critical") and stage not in self.notices:  # production steers once per stage
            text = budget_text(stage, self.cost, self.guard["cap_usd"])
            self.notices.add(stage)
            self._log({"type": "notice", "stage": stage, "text": text, "delivery": "tool_results"})
            self.extras.append(text)
        self._flush()

    # ------------------------------------------------------------------ main loop

    async def run(self) -> str:
        if self.restore():
            return self.termination
        try:
            while self.termination is None:
                last = self.history[-1]
                if last["role"] == "assistant":
                    if self._pending_uses():
                        await self._tools()
                        continue
                    if self.finished and not self.orch.done:
                        self._end("agent_finished", self.orch.key)
                        break
                    answer = self._answer()
                    act = self.orch.on_turn_end(answer)
                    if act["action"] == "send":
                        text = act["text"]
                        if self.pending_notice:
                            text, self.pending_notice = text + "\n\n" + self.pending_notice, None
                        self._log({"type": "user", "kind": act["kind"], "stage": act["stage"], "source": act.get("source"),
                                   "orch_text": act["text"], "text": text})
                        self.history.append({"role": "user", "content": [{"type": "text", "text": text}]})
                    elif act["action"] == "done":
                        self._end("completed")
                    else:
                        self._end(act["reason"], self.orch.key)
                    continue
                # the last message is the user's: the agent's turn
                if self.n_calls >= self.max_calls:
                    self._end("max_calls")
                    break
                if self.active_s >= self.max_active:
                    self._end("timeout")
                    break
                if self.cost >= self.guard["cap_usd"]:
                    self._end("budget_cap")  # production's gateway refuses calls past the run cap
                    break
                if self.ledger.remaining("agents") <= 1.0:
                    self._end("budget", "agents cap reached")
                    break
                resp = await self._agent_call()
                if resp is None:
                    break
                self._log({"type": "agent", "i": self.n_calls, **resp})
                self.history.append({"role": "assistant", "content": resp["content"]})
                self.n_calls += 1
                self.cost += resp["cost"]
                self.active_s += resp["latency"]
                self.ledger.add("agents", resp["cost"])
                if resp["stop_reason"] == "refusal":
                    self._end("refusal", resp.get("stop_details"))
                elif resp["stop_reason"] == "max_tokens":
                    self._end("max_tokens")
        except RuntimeError as e:
            if str(e).startswith("sim_error"):
                self._end("sim_error", str(e)[:500])
            else:
                raise
        return self.termination

    async def _agent_call(self) -> dict | None:
        import agents as A

        for attempt in range(3):
            try:
                async with self.sem:
                    return await self.agent.call(self.task["system"], self.tools, self.history)
            except A.AgentError as e:
                if not e.retryable or attempt == 2:
                    self._end("api_error", str(e)[:500])
                    return None
                await asyncio.sleep(20 * (attempt + 1))
        return None


# ----------------------------------------------------------------------------- running a set of tasks


def plan_rollouts(cfg: dict, tasks: list[dict], arms: list[str]) -> list[tuple[dict, list[tuple[str, int]]]]:
    reps = cfg["agents"]["repetitions"]
    out = []
    for t in tasks:
        a = [x for x in arms if x != "opus_b" or t.get("control")]
        out.append((t, [(arm, r) for arm in a for r in range(reps)]))
    return out


async def seed_cache(cache: TaskCache, rollouts: list[Rollout]) -> None:
    for r in rollouts:
        for ev in C.read_jsonl(r.log_path):
            if ev.get("type") == "tool" and ev.get("source") == "sim" and ev.get("cache_key"):
                cache.seed(ev["cache_key"], r.id, {"text": ev["content"], **(ev.get("sim") or {})})


async def run_all(cfg: dict, tasks: list[dict], arms: list[str], deps: dict, log=print) -> list[dict]:
    task_sem = asyncio.Semaphore(cfg["agents"]["task_concurrency"])
    summary = []

    async def one(task, plan):
        async with task_sem:
            cache = TaskCache()
            rs = [Rollout(cfg, task, arm, rep, deps | {"cache": cache}) for arm, rep in plan]
            await seed_cache(cache, rs)
            ends = await asyncio.gather(*(r.run() for r in rs), return_exceptions=True)
            for r, e in zip(rs, ends):
                if isinstance(e, BaseException):
                    log(f"  {r.id}: crashed {type(e).__name__}: {e}")
                    summary.append({"rollout_id": r.id, "termination": "crash", "detail": repr(e)[:300]})
                else:
                    summary.append({"rollout_id": r.id, "termination": e, **r.totals()})
                    log(f"  {r.id}: {e} after {r.n_calls} calls, ${r.cost:.3f}, {r.counts['tool_calls']} tools "
                        f"({r.counts['cache_hit']} cached), sim ${r.counts['sim_cost']:.3f}")

    await asyncio.gather(*(one(t, p) for t, p in plan_rollouts(cfg, tasks, arms)))
    return summary


def make_deps(cfg: dict, rd: Path, arms: list[str], fake: bool, ledger: C.Ledger) -> dict:
    import agents as A

    weights = "fake" if fake else W.resolve_weights(cfg)
    if fake:
        backend = W.FakeBackend()
        agents = {arm: A.FakeAgent(arm, fake_script) for arm in arms}
    else:
        backend = W.GradBackend(cfg, weights)
        agents = {arm: A.AgentClient(cfg, arm) for arm in arms}
    bank = O.PromptBank(json.loads((rd / "bank.json").read_text())) if (rd / "bank.json").exists() else None
    out = rd / ("rollouts_fake" if fake else "rollouts")  # offline runs never mix with paid logs
    out.mkdir(exist_ok=True)
    return {"agents": agents, "world_model": W.WorldModel(cfg, backend, ledger), "ledger": ledger, "bank": bank,
            "agent_sem": asyncio.Semaphore(cfg["agents"]["agent_concurrency"]), "weights": weights,
            "manifest": H.load_manifest(), "rollout_dir": out}


def fake_script(messages: list[dict]):
    """--fake: a scripted agent that calls tools twice per stage, then answers with valid stage JSON."""
    last = messages[-1]["content"]
    text = " ".join(b.get("text", "") for b in last if isinstance(b, dict) and b.get("type") == "text")
    n_tools_this_turn = 0
    for m in reversed(messages):
        if m["role"] == "user" and any(b.get("type") == "text" and b.get("text") != H.TOOL_LOADED for b in m["content"] if isinstance(b, dict)) \
                and not any(b.get("type") == "tool_result" for b in m["content"] if isinstance(b, dict)):
            break
        if m["role"] == "assistant":
            n_tools_this_turn += sum(b.get("type") == "tool_use" for b in m["content"])
    if n_tools_this_turn < 2:
        uid = f"toolu_{C.sha(json.dumps(messages[-1], sort_keys=True), 12)}"
        if n_tools_this_turn == 0 and len(messages) == 1:
            return [{"type": "tool_use", "id": uid, "name": "ToolSearch", "input": {"query": "select:mcp__posthog__exec", "max_results": 1}}], "tool_use"
        return [{"type": "tool_use", "id": uid, "name": "Bash", "input": {"command": f"grep -rn error src | head -{5 + len(messages)}"}}], "tool_use"
    del text
    stage_text = ""
    for m in reversed(messages):
        if m["role"] == "user" and not any(b.get("type") == "tool_result" for b in m["content"] if isinstance(b, dict)):
            stage_text = " ".join(b.get("text", "") for b in m["content"] if isinstance(b, dict) and b.get("type") == "text")
            break
    stage, _ = O.detect(stage_text)
    answers = {
        "actionability": {"explanation": "x", "actionability": "requires_human_input", "already_addressed": False},
        "priority": {"explanation": "x", "priority": "P2"},
        "presentation": {"title": "fix(x): y", "summary": "z"},
        "verification": {"current_state": "a", "outcome": "b", "checks": []},
    }
    ans = answers.get(stage, {"previous_finding_correct": False, "finding": {"signal_id": "s", "relevant_code_paths": [],
                                                                              "relevant_commit_hashes": {}, "data_queried": "q", "verified": True}})
    return [{"type": "text", "text": "```json\n" + json.dumps(ans) + "\n```"}], "end_turn"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--config", default=None)
    ap.add_argument("--limit", type=int, default=None, help="first N tasks (sample order)")
    ap.add_argument("--task-ids", default=None)
    ap.add_argument("--arms", default="opus,sonnet,opus_b")
    ap.add_argument("--fake", action="store_true", help="offline: scripted agents and a fake simulator (no spend)")
    args = ap.parse_args()
    cfg = C.load_config(args.config)
    rd = C.run_dir(cfg, args.run)
    tasks = C.read_jsonl(rd / "tasks.jsonl")
    if args.task_ids:
        ids = set(args.task_ids.split(","))
        tasks = [t for t in tasks if t["task_id"] in ids]
    if args.limit:
        tasks = tasks[: args.limit]
    arms = args.arms.split(",")
    ledger = C.Ledger(rd / ("ledger_fake.json" if args.fake else "ledger.json"), cfg["budget"])

    async def go():
        deps = make_deps(cfg, rd, arms, args.fake, ledger)
        C.write_json(deps["rollout_dir"] / "manifest.json", {"config_hash": cfg["_hash"], "weights": deps["weights"],
                                                         "tools_sha": deps["manifest"]["_sha"], "arms": arms, "tasks": len(tasks)})
        print(f"{len(tasks)} tasks, arms {arms}, weights {deps['weights']}, budget left: agents ${ledger.remaining('agents'):.2f}", flush=True)
        try:
            summary = await run_all(cfg, tasks, arms, deps, log=lambda s: print(s, flush=True))
        finally:
            await deps["world_model"].close()
        C.write_jsonl(deps["rollout_dir"] / "summary.jsonl", summary)
        print(json.dumps({"spent": ledger.spent}, indent=2))

    asyncio.run(go())


if __name__ == "__main__":
    sys.exit(main())

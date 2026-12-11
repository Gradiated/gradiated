"""Parity on archived runs (local private archive; skipped where it is absent):
the orchestrator replica reproduces the recorded orchestrator messages, and the simulator prompt built from a
rollout-style history equals the training formatter's output on the same run."""
import glob
import os

import pytest

import archive as AR
import build_dataset as B
import common as C
import orchestrator as O
import world_model as W

ARCHIVE = C.load_config()["archive"]
pytestmark = pytest.mark.skipif(not os.path.isdir(ARCHIVE), reason="private archive not on this machine")


def _runs(n_shards=24):
    shards = sorted(glob.glob(f"{ARCHIVE}/2026-11-*/replay-000[0-3].jsonl.zst"))[::4][:n_shards]
    for p in shards:
        yield from AR.iter_shard(p)


def test_orchestrator_replay_parity_at_least_95_percent():
    runs = match = 0
    for row in _runs():
        gens = AR.generations(row)
        final = AR.output_text(gens[-1]) if gens else None
        if not final:
            continue
        turns = O.original_turns(AR.full_messages(gens), final, AR.outputs_by_len(gens))
        if not turns or any(t["stage"] == "other" for t in turns):
            continue
        orch, ok = O.Orchestrator(O.plan_from_turns(turns, turns[0]["user"])), True
        for i, t in enumerate(turns):
            act = orch.on_turn_end(t["answer"])
            expected = turns[i + 1]["user"] if i + 1 < len(turns) else None
            if (expected is None and act["action"] != "done") or (expected is not None and act.get("text") != expected):
                ok = False
                break
        runs += 1
        match += ok
    assert runs >= 50
    assert match / runs >= 0.95, f"{match}/{runs}"


def _anthropic_history(msgs):
    """Archive messages -> what a rollout holds: no system messages (harness notes), same blocks."""
    return [m for m in msgs if m["role"] != "system"]


def test_simulator_prompt_matches_training_formatter():
    checked = 0
    for row in _runs(8):
        gens = AR.generations(row)
        if not gens:
            continue
        msgs = max(gens, key=lambda g: len(g["input"]))["input"]
        ref = B.convert_run(row)
        if not ref or len(ref["turns"]) < 4:
            continue
        hist = _anthropic_history(msgs)
        # The k-th tool call: history up to its assistant message, earlier results of that message as partial.
        calls = [(j, b) for j, m in enumerate(hist) if m["role"] == "assistant" and not isinstance(m["content"], str)
                 for b in m["content"] if b.get("type") == "tool_use"]
        for k in (0, len(calls) // 2, len(calls) - 1):
            j, b = calls[k]
            last = hist[j]
            ids_before = [x["id"] for x in last["content"] if x.get("type") == "tool_use"]
            ids_before = ids_before[: ids_before.index(b["id"])]
            results = {r["tool_use_id"]: r for m in hist[j + 1:j + 2] if m["role"] == "user" and not isinstance(m["content"], str)
                       for r in m["content"] if r.get("type") == "tool_result"}
            partial = [results[i] for i in ids_before if i in results]
            conv = W.sim_conv(W.archive_view(hist[: j + 1], partial, b["id"]))
            got = conv["messages"][:-1]
            want = ref["messages"][: 2 + 2 * k]
            assert got == want, f"call {k} of {row['task_run_id']}"
            p = W.window_prompt(conv, B.WINDOW_EST, B.CARRY_EST)
            if p is not None:
                assert p["messages"][-1]["content"].endswith(got[-1]["content"]) and p["messages"][0]["content"] == B.SYSTEM_PROMPT
            checked += 1
        if checked >= 30:
            break
    assert checked >= 15

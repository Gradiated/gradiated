# Counterfactual router dataset from the neural world model: operational plan

Status: plan for review, nothing paid launched. Branch `rb876/router-counterfactual` (from `rb876/learning-env`).
Scope: dataset construction and evaluation only. The router is not trained here.

## 1. What exists and what we reuse

| Need | Existing piece | Reuse |
|---|---|---|
| Production tasks | Signals archive `/srv/rsync-upload/signals-research-28d/dataset` (136,954 runs, Nov 4 – Dec 1). `router_input` = system message(s) + first user message, exactly the router's input. Replay shard = the full original trajectory. | Task source and audit reference |
| Held-out teams | The world-model held-out split, `dataset-windows/eval.jsonl` (61 teams). `train_stream.py` excluded these teams from every shard. | Sampling pool: every archive run from those 61 teams, not only the 1/8 we read |
| World model | Streaming B run (`qwen/qwen3.5-4b` + LoRA). Its final export lands around 16:30 UTC Dec 11. Best so far is `ckpt_98351c8254dfcae5efa090a7` (held-out NLL 0.986). | Frozen simulator |
| Simulator formatting | `build_dataset.convert_run` (role flip, `[END_USER]` / `[AGENT_MESSAGE]` / `[AGENT_TOOL_CALL]`) and `build_dataset.windows` (≤ ~33k estimated tokens, task prompt plus 8k carry) | The exact training format at inference, by calling the same functions |
| Simulator inference | `replay.replay()`: one Grad sample-only session, weights hot-swapped, render-based length check | Batched sampling client (extended for closed-loop) |
| Sampling config | Probe and replays: temperature 1.0 (greedy loops in 27% of calls, sampling in 2%), `max_tokens` 1,024, thinking off | Default simulator config |
| Signals orchestrator | PostHog `products/signals/backend/report_generation/research.py`: per-signal finding, actionability, priority, title and summary, verification plan, JSON retry | Port its stage machine and prompt templates |
| Agents and judge | Internal AI Gateway: `/v1/messages` (Anthropic) and `/v1/chat/completions` (OpenAI). Live: `claude-opus-5-5`, `claude-sonnet-5-5`, `gpt-6.2-astra`. The router campaign's `gateway.request()` helper. | Agent and Astra clients |
| Viewer | `run_view.py` (whole runs, window by window) | Extended to original plus two rollouts plus judgments |
| Accounting | Archive `total_cost_usd` per production generation | Calibration: simulated Opus cost vs real Opus cost on the same task |

Measured production baseline (530 runs): Opus cost per run median $0.93, mean $1.05, p90 $1.47 (input almost all cache reads). Tool calls per run median 14 (p90 23); model calls median 15 (p90 26); orchestrator user turns 3–7.

## 2. Comments on the brief

Strong: dataset-only scope, held-out teams, agent costs separate from simulator and judge, versioned judge prompts, rejected rollouts kept, continuous ΔR and ΔC, and the Opus-vs-Opus control (keep it).

Gaps that change the implementation:

1. **A task is a multi-turn orchestrated session, not one opening prompt.** After each agent answer, Signals sends the next stage: signal 2…n, then actionability, then priority (actionable only), then title and summary, then the verification plan (actionable only). Invalid JSON gets a retry prompt. The brief's loop would stop after the first finding. The rollout engine needs an orchestrator replica (§4.3), and the reward is judged on the final report, not on one answer.
2. **The archive has no tool definitions.** `tools` is null in every recorded generation. Both agents need identical, faithful schemas for Claude Code's built-ins, the PostHog MCP `exec` tool, and `task_summary_update` / `finish`, including deferred loading through ToolSearch. Plan: capture the `tools` array once from the stock local Signals agent (definitions only, no customer data) into a versioned manifest (§4.2).
3. **The two agents live in different simulated worlds.** Each history produces its own simulated facts, so ΔR mixes agent quality with environment luck. Mitigations:
   - **Consistency cache:** identical read-only calls within a task return the same simulated response for both agents.
   - **Opus-vs-Opus control:** measures the remaining noise.
   - **Pair-compatibility check:** the brief's own check.
4. **The simulator sees the agent's text** (`[AGENT_MESSAGE]` is part of the training format), so it can echo the agent's hypothesis. The "agent independence" dimension is the right detector. Also add an ablation flag that blanks agent text in the simulator context. It's off by default, because it is out of distribution.
5. **The world model is trained only on Opus**, so it may be worse on Sonnet's calls, and the judge may then penalise Sonnet for simulator errors. Brief question 4 covers this. Report validity per agent and per tool family.
6. **Known simulator limits will dominate validity.** It invents numbers, file contents and repository hits, has no read-after-write state for the scratchpad, and truncates long outputs at 1,024 tokens. Bash is about 60% of calls, so expect a low pass rate on Bash-heavy tasks. Report it; don't tune it away.
7. **Deterministic harness tools:** ToolSearch (returns a `tool_reference`), `task_summary_update` (a fixed acknowledgement) and `finish` are harness metadata, not environment data. Emulating them exactly is cheaper and more faithful than simulating them. Configurable, default on.
8. **Cost realism:** simulated runs can be longer than real ones, for example after a fabricated lead. Compare simulated Opus cost with recorded production cost on the same task, and report that ratio next to ΔC.
9. **Judge noise:** add a judge test–retest on 20 pairs (same pair, swapped order) next to the Opus-vs-Opus control. Together they separate rollout noise from judge noise.
10. **Data handling, needs confirmation:** held-out customer traces go to Anthropic (agents, via the gateway) and to OpenAI (Astra). Confirm this is covered before Phase 3. The router campaign already sent openings to Sol and Astra.
11. **Operations:** long jobs must run as systemd services with resume, because agent-session restarts kill child processes. On this host the gateway resolves only by IP (100.109.126.10). Concurrent sampler ops each reserve their worst-case cost, so caps must allow for that.

## 3. Configuration (one versioned YAML, hashed into every output)

- `sampling`:
  - `n_tasks` = 100, `seed`
  - `held_out_split` = the dataset-windows eval teams
  - `min_tool_calls` = 3, `max_original_tokens`
  - dedupe by `task_id` and by opening hash
  - exclusions: no system message, partial or midnight-split runs, `<think>`-tagged runs, re-research runs (optional)
- `agents`:
  - models `claude-opus-5-5` and `claude-sonnet-5-5`
  - `effort` (per model; decision 2)
  - adaptive thinking, `max_tokens` per call
  - `max_model_calls` = 60 per rollout (about 2× production p90), `max_wall_s`, `repetitions` = 1
  - `opus_control_tasks` = 20
- `world_model`:
  - `weights` (decision 1), `temperature` 1.0, `max_tokens` 1,024
  - window budget 33k estimated tokens, carry 8k
  - `deterministic_tools` on, `consistency_cache` on, `blank_agent_text` off
- `judge`:
  - model `gpt-6.2-astra`, effort, temperature 0
  - prompt versions `validity_v1` and `compare_v1`, `retest_pairs` = 20
  - transcript caps for the judge view
- `budget`: hard USD caps per component (agents, simulator, judge) and a total. Price tables are in config. Every stage refuses to start if its estimate exceeds the remaining cap.
- `splits`: train/val/test 70/15/15, grouped by task and by team, from a seed.

## 4. Components (`research/experiments/2026-12-11-router-counterfactual/`)

1. **`tasks.py` (Phase 1).**
   - Scans all shards for held-out teams and builds candidate tasks.
   - Samples with the seed. Writes `tasks.jsonl` with `task_id`, `group_id` (team), opening (system plus first user), the orchestrator stage inputs, a tool-family profile (has Bash?), and a pointer to the original trajectory.
   - The original goes to `originals/` for audit only. It is never passed to an agent.
2. **`tools_manifest/` plus `capture_tools.py`.**
   - Runs the stock local Signals agent once behind a logging proxy that saves only the request `tools` array.
   - Freezes `tools_v1.json` (sha256 recorded). The harness serves the same deferred-tool behaviour (ToolSearch loads MCP tools).
   - Fallback if capture is blocked: reconstruct from the Claude Code and PostHog MCP sources and label the result reconstructed.
3. **`orchestrator.py`.**
   - A stage machine ported from `research.py`. Each stage prompt is taken verbatim from the archived run when the branch matches, and rendered from the ported template when it doesn't (for example, Sonnet judges a report actionable but the original Opus didn't).
   - JSON validation and retry, mirroring PostHog's.
   - Test: replaying archived Opus answers through it must reproduce the recorded orchestrator messages byte for byte on at least 95% of runs.
4. **`world_model.py`.**
   - Builds the simulator prompt from the rollout's own history with `convert_run`-equivalent formatting and the last `windows()` window. Parity test against the training formatter on archived runs.
   - Micro-batches pending tool calls from all active rollouts into one Grad sample op. The batch is checked with free `render` for length, and over-long prompts shrink the carry first.
   - Handles deterministic tools and the consistency cache (read-only tools only; mutating calls like remember, update and finish bypass it).
   - Logs every call with prompt hash, window, latency and tokens.
5. **`agents.py`.**
   - Anthropic Messages via the gateway, with streaming and top-level prompt caching (stable tools then system then messages).
   - Append-only history, so thinking blocks are passed back unchanged.
   - Retries 429 and 5xx with jitter; concurrency at most 10.
   - Records usage (input, cache write, cache read, output) and cost at list prices: Opus $4 / $20, cache read $0.20; Sonnet $2 / $10, cache read $0.10; cache writes 1.25× input.
6. **`rollout.py` (Phase 2).**
   - An asyncio engine. One rollout is an append-only event log (agent call, tool call, simulator response, orchestrator turn), so resume means replaying the log.
   - Limits per rollout; termination reasons: `completed`, `max_calls`, `timeout`, `refusal`, `api_error`, `invalid_json_exhausted`, `budget`.
   - Never executes a tool. Runs as a systemd unit.
7. **`astra.py` plus `prompts/validity_v1.md`, `compare_v1.md` (Phases 3–4).**
   - Versioned prompts with sha256.
   - The judge sees the transcript with per-output caps and step numbers.
   - Validity covers the 7 dimensions, the verdict, issues and the first critical failure, plus a separate pair-compatibility call.
   - Comparison is blind: random A/B order, model names stripped, ties and abstention allowed. Real production evidence is given as a separate "verified facts" section, scored separately from internal consistency.
   - Strict JSON schema with one repair retry; raw replies kept.
8. **`dataset.py` (Phase 5).** Accepted pairs become JSONL in the brief's schema. ΔR comes from judge quality, ΔC from agent cost only. Deterministic grouped splits. `simulation_only: true`.
9. **`analysis.py` plus `viewer.py` (Phase 6).**
   - The report answers questions 1–8, split by Bash vs no Bash and by agent.
   - Baselines: always Sonnet, always Opus, random, oracle.
   - Shows the Opus-vs-Opus noise floor, judge test–retest, and simulated vs production cost.
   - The viewer shows original | Opus | Sonnet side by side with validity issues pinned to steps and the comparative verdict. It is local, because it holds trace content.
10. **`estimate_costs.py`:** dry-run cost and time estimate from a config before any paid stage.

Runtime output goes to `.agents/runtime/router-cf/<run_id>/` (ignored). The repo gets code, prompts, config, tests and an aggregate report.

## 5. Offline tests (no spend)

- Task sampler: determinism, held-out-only, dedupe, exclusions.
- Orchestrator replay parity on archived runs (byte match at least 95%; branch coverage for actionable and not actionable).
- Simulator prompt parity with `build_dataset` on archived runs, including windows and carry.
- Rollout engine with fake agents (scripted tool calls, parallel calls, refusals, invalid JSON) and a fake simulator. Covers limits, termination reasons, log replay and resume after a kill.
- Judge pipeline with fixture transcripts and a fake Astra: schema validation, A/B randomisation, model-name scrubbing.
- Dataset export: ΔR and ΔC arithmetic, grouped splits with no team or task in two splits.
- Cost estimator against the measured replay and production numbers.

## 6. Cost estimate (pilot: 100 tasks plus 20-task Opus-vs-Opus control plus 20-pair judge retest)

| Component | Basis | Estimate |
|---|---|---|
| Opus rollouts (120) | production mean $1.05 per run, p10–p90 $0.68–1.47 | ~$126 ($82–176) |
| Sonnet rollouts (100) | half the per-token price, similar volume, more if more steps | ~$55 ($35–90) |
| Simulator | ~2,500 simulated calls × ~15k-token prompts; measured $0.80 per M on recent replays ($0.30 per M on Dec 10) | ~$30 ($12–40) |
| Astra | ~26M input + 1M output tokens (validity 220 × ~50k; comparison 140 × ~110k). Price per token to confirm. | ~$80–160 |
| **Total** | | **~$300–450; propose a hard cap of $500** |

Smoke first: 3 tasks, both agents, judged. About $10.

Wall clock: about 3,500 agent calls at 10 concurrent and 30–60 s each, so 4–7 h; judging 1–2 h.

## 7. Milestones and gates

1. **M0:** scaffold, config, gateway client with IP fallback, model check, tool-manifest capture.
2. **M1:** task sampler and orchestrator replica, with replay-parity tests.
3. **M2:** world-model client, with prompt-parity tests.
4. **M3:** rollout engine and offline tests. **Gate:** 2-task real smoke (about $5) and a manual look in the viewer.
5. **M4:** Astra prompts v1, judge pipeline and offline tests. **Gate:** judge the smoke outputs and read them by hand.
6. **M5:** dataset export, analysis and viewer.
7. **M6:** **gate** 20-task pilot with control and retest (about $90). Review noise vs signal. Then **gate** the 100-task pilot (about $350).

## 8. Decisions needed

1. World model: the streaming run's final export (default) or its best-NLL checkpoint.
2. Agent effort. Opus 5.5 defaults to `medium` and Sonnet 5.5 to `high`. Proposal: both at `high`, or match production if Claude Code's setting is known.
3. Data handling: confirm that held-out customer traces may go to OpenAI (Astra) and Anthropic via the gateway.
4. Astra: `gpt-6.2-astra` (live) and its price; the judge budget cap.
5. Defaults to confirm: deterministic harness tools on, consistency cache on, the full multi-stage Signals session on.

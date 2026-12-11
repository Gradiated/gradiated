# Counterfactual router dataset from the neural world model

Status: pipeline built and tested offline; 2-task paid smoke run. Plan and decisions: [PLAN.md](PLAN.md).
Scope: dataset construction and evaluation only. No router is trained here.

For a held-out Signals research task, Claude Opus 5.5 and Claude Sonnet 5.5 (both at effort `medium`) each run
the whole multi-stage session against the frozen world model. Astra (`gpt-6.2-astra`) then judges each rollout's
validity, whether a pair of rollouts can be compared, and which one did better. The dataset row is ΔR (quality
difference) and ΔC (agent cost difference), both kept continuous. Every row is `simulation_only`.

## Pipeline

| Step | Command | Output (under `.agents/runtime/router-cf/<run>/`, ignored) |
|---|---|---|
| Tasks | `python tasks.py --run RUN [--n 100]` | `tasks.jsonl`, `originals/` (audit only), `bank.json`, `tasks_meta.json` |
| Estimate | `python estimate_costs.py --run RUN [--tasks N]` | low / mid / high per component; exits 2 past a cap |
| Model check | `python agents.py --check` | a few cents: both models, effort, caching, ToolSearch deferred loading |
| Rollouts | `python rollout.py --run RUN [--limit N] [--arms opus,sonnet,opus_b]` | `rollouts/<task>.<arm>.r<rep>.jsonl` (append-only, resumable) |
| Judge | `python astra.py --run RUN [--stages validity,pair,compare,retest]` | `judgments/{validity,pair,compare,retest}/*.json` |
| Dataset | `python dataset.py --run RUN` | `dataset/pairs.jsonl`, `train/val/test.jsonl`, `control.jsonl` |
| Report | `python analysis.py --run RUN` | `dataset/report.json`, `dataset/REPORT.md` (aggregates only) |
| Viewer | `python viewer.py --run RUN` | `viewer.html` (private: holds trace content; never publish) |

Every stage accepts `--fake`. It runs offline with scripted agents, a fake simulator and canned judge replies, and
writes to `*_fake` directories. Long paid stages run under systemd, so an agent-session restart cannot kill them.
Re-running the same command resumes from the logs:

```
systemd-run --unit router-cf-RUN --working-directory=$PWD --setenv=PYTHONUNBUFFERED=1 \
  /bin/bash -c "exec <venv>/bin/python rollout.py --run RUN >> <runtime>/RUN/rollout.out 2>&1"
```

Tests: `python -m pytest -q tests/` (27 tests, about 6 s). The archive parity tests skip where the private archive is absent.

## How a rollout works

- **Task (Phase 1).** An archived run from one of the 61 teams the world model never trained on (`train_stream.py`
  excluded them). The agents receive the router's input: the production system prompt and first user message.
  Exclusions:
  - re-research runs
  - runs that did not finish the session
  - runs with literal `<think>` tags
  - runs where the opening or a signal prompt is cut short in the archive
  - duplicates
  
  The sample is seeded, with at most 5 tasks per team.
- **Orchestrator.** `orchestrator.py` replicates PostHog's Signals driver: signal 1…N → actionability → priority
  (when actionable) → title and summary → verification plan (when actionable) → supersede (re-research only).
  - Stage prompts depend only on the report, so they are sent verbatim from the archived run.
  - A branch the original never reached takes its prompt from a bank of the same team's runs.
  - JSON extraction is PostHog's own code, ported verbatim.
  - Retries match production: one per stage; four for the verification plan, with its own prompt.
- **Environment.** Every environment tool call goes to the world model (`world_model.py`). The prompt is the rollout's
  own history, passed through the training formatter itself (`build_dataset.convert_run` and `windows`, with an 8k carry).
  - Calls from all active rollouts are micro-batched into one Grad sample op.
  - Harness tools return what production returns:
    - ToolSearch emits `tool_reference` blocks, so the API loads deferred tools exactly as in production.
    - `task_summary_update` and `finish` return their production replies.
  - Identical read-only calls within a task share one simulated answer (consistency cache), keyed on the writes made so far.
  - Nothing real is ever executed.
- **Agents.**
  - Same system prompt, tools, limits and harness for both arms.
  - Adaptive thinking, streamed, 5-minute prompt caching (production's tier).
  - Append-only history, so thinking blocks return unchanged.
  - No server-side model fallback: a refusal ends the rollout rather than mixing in another model.
  - Production's budget guard is mirrored: notices at 50% and 70% of the $10 run cap, tools blocked at 90%.
- **Judge (Phases 3–4).**
  - Versioned prompts in `prompts/`, sha256 stored with every judgment.
  - Model names are scrubbed, A/B order is seeded and random, and ties and abstentions are allowed.
  - A reply that fails the schema gets one repair turn; raw replies are kept.
  - The production answer is never shown to the judge, because it came from Opus.

## Measured so far

| Check | Result |
|---|---|
| Orchestrator replay parity (archived Opus answers replayed through the replica) | 218 of 220 runs (99.1%) reproduce every recorded orchestrator message byte for byte, including retries with validation errors |
| Simulator prompt parity vs the training formatter | exact on every checked call (test) |
| Prompt repair (archive cut a stage prompt) | 45 of 48 artificially cut presentation prompts rebuilt exactly; 17 of the 100 sampled tasks use a repaired prompt |
| Sample (`pilot100`) | 7,066 held-out runs → 5,361 eligible → 100 tasks from 38 teams; 79 single-signal; production verdicts 61 immediately actionable, 6 human input, 33 not actionable; mean production cost $1.13 |
| Model check | Opus and Sonnet both load the deferred `exec` tool through ToolSearch via the gateway |

## Caveats found while building

- The archive capture shortens old messages as a run grows (`…[truncated]`). `archive.full_messages` rebuilds each
  message from its longest copy across generations, and answers come from generation outputs. The world model was
  trained on the shortened copies, so at inference it sees fuller histories than in training.
- Every eligible held-out task used Bash in production (Bash is 46% of calls). The report therefore splits tasks into
  Bash-heavy and Bash-light rather than Bash vs none, and splits rollouts by the agent's own Bash use.
- No tool schemas are archived. `tools_manifest/tools_v1.json` is reconstructed from PostHog's harness and MCP
  sources and from observed inputs. 21 of the 100 tasks list customer MCP servers (browser, Temporal and others)
  as deferred tools; those get generic schemas, the same for both agents.
- The gateway defaults to 1-hour cache writes (2× input). The agents ask for 5-minute writes (1.25×), which is what
  production paid, so ΔC is at production prices.
- `gpt-6.2-astra` pricing is an assumption ($2.50 / $15 per million tokens); the repo holds only a placeholder.
- Claude Code's mid-run reminders ("the user hasn't heard from you…") are not replayed.

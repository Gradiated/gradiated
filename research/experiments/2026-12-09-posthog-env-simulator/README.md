# PostHog Signals environment simulator (SFT)

- **Question:** can a small model learn to simulate the tool environment of PostHog Signals research agents? Given the conversation so far and one agent tool call, the model predicts the exact tool response. Knobs match the sister multi-turn tool-use experiment so the two can be compared directly.
- **Data:** the private Signals research archive (PostHog US, Nov 4 – Dec 1 2026, runs from every team that uses Signals). It stays on the dev host and is never committed. [build_dataset.py](build_dataset.py) reads every 8th replay shard from all 28 days: 17,065 runs. 3,412 of them are at most ~30k estimated tokens; 1,100 were sampled with a seeded hash.
- **Format (Filter #1, packed multi-turn):**
  - The agent's system prompt, tool schemas and harness `<system-reminder>` blocks are replaced by a short simulator prompt.
  - Each user turn holds any new `[END_USER]` / `[AGENT_MESSAGE]` text, then one `[AGENT_TOOL_CALL name=…]` with compact JSON arguments. Each assistant turn holds the raw tool response. Parallel calls become sequential pairs.
  - Each run is one sequence, rendered with `tr.render(train_on="all_assistant", thinking="off")`. Weights are zeroed on truncated or incomplete responses (`…[truncated]`, `<persisted-output>`, `exceeds maximum allowed tokens`, missing results, media) and on any turn cut by `max_seq_len`.
  - Three runs whose tool output contained literal `<think>` tags were excluded, because the Qwen template refuses them when thinking is off.
- **Split:** 90/10 by `originating_team_id` (the account/project), with no team on both sides.
- **Training:** [train.py](train.py), Grad Trainer API (`client.trainers.create`):
  - `qwen/qwen3.5-4b` with LoRA r32/α64, for 2 epochs.
  - Cosine lr from 3e-4 with 5% warmup; AdamW (wd 0.01, clip 1.0).
  - ~128k-token optimizer steps built from ≤28k-token micro-batches, with `CrossEntropy(scale=1/step_trained_tokens)`.
  - Full held-out eval at step 0 and every 0.2 epochs; `save_state` whenever eval NLL improves; final LoRA exported.
  - Greedy generation on 24 held-out calls from unseen teams, plus two closed-loop checks, at step 0 and at the end.
  - [summarize.py](summarize.py) prints the tables below from a run directory.

## Results (measured, Dec 9 2026; trainer `trn_2f9031457c67a925ba5248ad`)

**Dataset**

| | train | eval |
|---|---|---|
| conversations / teams | 990 / 397 | 110 / 55 |
| total tokens | 19.66M | 2.30M |
| supervised tokens | 11.56M (58.8%) | 1.35M (58.8%) |
| trained turns | 10,742 | 1,228 |
| masked as truncated | 206 turns, 1.33% of assistant tokens | 24 turns, 0.88% |

- Steps hold 5.9 traces on average, against 15–20 in the sister run, because these runs average ~20k tokens even after the 30k filter. Step size was held at 128k tokens.
- `posthog.scout-scratchpad-search` (dumps of a team's shared memory store) is 56% of supervised tokens.

**Held-out eval** (NLL per supervised token)

| step | epoch | eval/nll | eval/ppl |
|---|---|---|---|
| 0 | 0.0 | 2.915 | 18.44 |
| 34 | 0.2 | 1.387 | 4.00 |
| 68 | 0.4 | 1.339 | 3.82 |
| 101 | 0.6 | 1.318 | 3.74 |
| 135 | 0.8 | 1.303 | 3.68 |
| 168 | 1.0 | 1.292 | 3.64 |
| 202 | 1.2 | 1.288 | 3.63 |
| 236 | 1.4 | 1.289 | 3.63 |
| 269 | 1.6 | 1.284 | 3.61 |
| 303 | 1.8 | **1.281** | **3.60** |
| 336 | 2.0 | 1.281 | 3.60 |

Total cost: $19.63 for 65.4M tokens, against a $28.44 cap. That cap is 1.3× the planned token cost including all 11 eval passes; the literal 2 × (train + eval) formula gives $18.96, which would not cover them. Artifact: `posthog-env-sim-qwen35-4b@2026-12-09-1`. Best checkpoint: step 303.

**Per-tool held-out PPL** (top 12 by eval turns; Bash grouped by command type, PostHog exec by sub-command)

| tool | category | step 0 | best (303) |
|---|---|---|---|
| ToolSearch | state/ack | 7.42 | 1.00 |
| task_summary_update | state/ack | 108.1 | 1.19 |
| posthog.scout-scratchpad-remember | state/ack | 1.24 | 1.09 |
| posthog.info (schema) | lookup | 8.01 | 1.03 |
| posthog.execute-sql | lookup | 21.9 | 1.90 |
| bash.git | lookup | 68.8 | 3.10 |
| bash.read | lookup | 11.9 | 3.29 |
| bash.gh | lookup | 24.2 | 3.41 |
| posthog.scout-scratchpad-search | lookup | 19.0 | 4.36 |
| bash.search | lookup | 18.6 | 4.39 |
| bash.loop | open-ended | 99.1 | 2.41 |
| bash.other | open-ended | 247.7 | 2.63 |
| *all state/ack* | | 1.53 | 1.09 |
| *all lookup* | | 19.4 | 3.80 |
| *all open-ended* | | 162.5 | 2.52 |

There is no ask-user tool in these runs, so "open-ended" means free-form shell commands.

**Greedy generation** (temperature 0, max_tokens 384, 24 calls from unseen teams, 6 of them with JSON ground truth)

| metric | step 0 | final |
|---|---|---|
| valid_json_rate | 1.00 | 0.67 |
| key_jaccard | 0.00 | 0.63 |
| exact_match_rate | 0.00 | 0.17 |

- Step 0's 100% valid JSON is an artifact: the base model echoed a `{"type":"tool_reference",…}` stub, which parses but has no correct keys.
- Both final JSON misses ran past 384 tokens on short ground truths.
- The 4 final exact matches are ToolSearch ×2, `task_summary_update` and `finish`, i.e. deterministic acknowledgement tools.

**Closed-loop state consistency** (3 held-out contexts each, step 0 → final)

- Bash `cat > file` then `cat file`: 2/3 → 3/3. The base model already copies heredoc content.
- `scout-scratchpad-remember` then `scout-scratchpad-search` for the new key: 0/3 → 0/3.
  - After training, the write is acknowledged in the correct format.
  - The search returns a realistic 20-row dump of unrelated entries and never surfaces the new note.
  - This matches the training data, where searches return the team's existing store. The simulator learned the format of the store, not read-after-write consistency.

## Takeaways

- SFT cuts held-out NLL by 56% (PPL 18.4 → 3.6). Most of the gain arrives within 0.2 epochs, and the second epoch adds about 1%.
- Acknowledgement and deterministic tools become nearly exact (PPL ≈ 1.0–1.2). SQL results reach PPL 1.9.
- Code-search, file-read and scratchpad-search outputs remain the hard part (PPL 3.3–4.4). They depend on repository and store contents the simulator never sees.
- Read-after-write consistency for the scratchpad does not emerge from SFT on these traces. A simulator meant for RL would need explicit state or synthetic write/read pairs.

Reproduce: `python build_dataset.py --shard-stride 8 --max-convs 1100`, then `python train.py` with the Grad SDK and `AI_GATEWAY_GRADIATED_API_KEY` from `.env`. Run output goes to `.agents/runtime/learning-env/`, which is ignored.

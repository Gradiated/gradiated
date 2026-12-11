# PostHog Signals environment simulator (SFT)

Why this experiment exists, what it set out to learn and why it is designed this way: [RATIONALE.md](RATIONALE.md).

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

## Probe: fidelity, collapse and variability (measured, Dec 10 2026)

[probe.py](probe.py) runs one sample-only session and switches between the base model and the exported LoRA. It uses 52 held-out calls from unseen teams: 4 for each of the 12 most frequent tools, plus scratchpad search.

- Each call gets a greedy output and 8 samples at temperature 1 (max 1,024 tokens).
- Lookup and open-ended calls also get a swap test: the call is replaced by another call of the same tool while the context stays the same.
- Similarity is `difflib` ratio on the first 2,500 characters.
- Cost: $4.35. A first attempt stopped at its $8 cap after spending $2.16, because sampling bills the prompt once per sample.

| metric | base | SFT | real responses |
|---|---|---|---|
| greedy similarity to real response | 0.21 | 0.57 | 1 |
| greedy exact match | 0.00 | 0.21 | 1 |
| greedy first line (header/format) matches | 0.06 | 0.60 | 1 |
| output changes when the call is swapped | 0.73 | 0.95 | |
| cross-call similarity (same tool, different calls) | 0.37 | 0.38 | 0.40 |
| copies an earlier context response (≥ 0.9 similar) | 25% | 0% | 0% |
| text covered by training-response shingles | 0.29 | 0.40 | 0.43 |
| greedy outputs ending in a repetition loop | 2 / 52 | **8 / 52** | 0 |
| sampled outputs ending in a repetition loop | 0 / 416 | 11 / 416 | |
| distinct samples (of 8) | 0.97 | 0.82 | |
| mean pairwise similarity of samples | 0.25 | 0.54 | |
| mean sample similarity to real / best of 8 | 0.14 / 0.28 | 0.54 / 0.67 | |
| ρ(sample agreement, greedy accuracy) | −0.13 | **0.78** | |

Per tool (SFT greedy similarity to real / pairwise similarity of samples / distinct samples of 8):

| tool | sim | pairwise | distinct |
|---|---|---|---|
| ToolSearch, task_summary_update | 1.00 | 1.00 | 1 of 8 (deterministic, all exact) |
| scratchpad-remember (echo of the write) | 0.98 | 0.93 | 8 of 8 |
| scout-notes-list | 0.97 | 0.97 | 8 of 8 |
| posthog info (schema) | 0.74 | 0.81 | 6.5 of 8 |
| execute-sql | 0.56 | 0.34 | 8 of 8 (header always right; row counts vary) |
| bash gh / git / loop / other | 0.38–0.46 | 0.22–0.49 | 5–8 of 8 |
| bash search / read | 0.16–0.27 | 0.15–0.26 | 8 of 8 |
| scratchpad-search | 0.10 | 0.17 | 8 of 8 |

### What the probe shows

- **No global collapse.**
  - SFT outputs depend on the call: a swapped call changes the output 95% of the time.
  - Outputs for different calls are no more alike than the real responses are (0.38 vs 0.40).
  - The model never copies an earlier response from the context, while the base model does in 25% of calls.
  - Verbatim overlap with training responses matches what real responses share with training (0.40 vs 0.43). Generated text has no long verbatim copies of other teams' notes: the longest run is ~120 characters, against 164 for real responses.
- **Variability tracks how predictable each tool is.**
  - Acknowledgement tools collapse to one output, which is correct because they are deterministic.
  - Lookups stay diverse. Sample agreement predicts greedy accuracy (ρ = 0.78; base −0.13), so sample spread can serve as a usable confidence signal.
  - Best-of-8 similarity (0.67) is higher than greedy (0.57).
- **Collapse modes that do occur:**
  1. **Greedy repetition loops** on long free-form outputs (git, gh, grep and file reads), e.g. a repeated `warning: redirecting …` line or file path. Temperature-1 sampling loops less often (2.6%).
  2. **Scratchpad search falls back to the most common training shape.** For 3 of 4 calls the greedy answer is a full 20-row page of plausible but invented entries, even when the real store returned 0 rows; samples return 20 rows in 22 of 32 cases. SQL calls with empty real results also often get invented rows when sampled (two calls: greedy 0 and 20 rows; samples 0–21 rows). The model has no signal that a result should be empty.
  3. **File contents and search hits are invented.** `sed`, `cat` and `grep` outputs are plausible code, not the real file, because the simulator never sees the repository (similarity 0.16–0.27).

### Viewer

[replay.py](replay.py) mocks every call of 3 held-out traces (38 calls), teacher-forced, with both models ($0.22). Mean similarity to the real responses per trace: fine-tuned 0.53 / 0.35 / 0.44, base 0.20 / 0.22 / 0.15. [viz.py](viz.py) builds a self-contained local page from the replay and probe outputs:
- trace replay, turn by turn, with a play mode
- probe gallery with all 8 samples per call

The page embeds private trace content, so it is written to `.agents/runtime/learning-env/probe/viewer.html` and must not be published or committed.

## Takeaways

- SFT cuts held-out NLL by 56% (PPL 18.4 → 3.6). Most of the gain arrives within 0.2 epochs, and the second epoch adds about 1%.
- Acknowledgement and deterministic tools become nearly exact (PPL ≈ 1.0–1.2). SQL results reach PPL 1.9.
- Code-search, file-read and scratchpad-search outputs remain the hard part (PPL 3.3–4.4). They depend on repository and store contents the simulator never sees.
- Read-after-write consistency for the scratchpad does not emerge from SFT on these traces. A simulator meant for RL would need explicit state or synthetic write/read pairs.

Reproduce: `python build_dataset.py --shard-stride 8 --max-convs 1100`, then `python train.py` with the Grad SDK and `AI_GATEWAY_GRADIATED_API_KEY` from `.env`. Run output goes to `.agents/runtime/learning-env/`, which is ignored.

Long traces ([explainer.html](explainer.html)): `build_dataset.py --mode truncate` (A) keeps every run and lets `tr.render` cut it at 32,768 tokens. The response crossing the cut is masked, later ones are dropped. `--mode windows` (B) splits each run into windows of at most ~33k estimated tokens (~29.8k rendered). Each later window restarts with the task prompt plus up to 8k estimated tokens of carried pairs, at weight 0, so every response is trained once. On 80 long runs it trained 99.3% of responses. Runs are filtered, sampled and split before formatting, so A and B built from the same runs share a split. `train.py --eval-dataset` scores both on the same held-out windows, and logs `eval_pos/early_nll` and `eval_pos/late_nll`. Pilot, long runs only:

```
python build_dataset.py --mode truncate --min-est 30001 --max-convs 2200
python build_dataset.py --mode windows  --min-est 30001 --max-convs 2200
python train.py --dataset .agents/runtime/learning-env/dataset-truncate --eval-dataset .agents/runtime/learning-env/dataset-windows
python train.py --dataset .agents/runtime/learning-env/dataset-windows
```

Streaming B (`train_stream.py`): a single pass with no epochs. Archive shards are read in a seeded random order. Each run becomes windows with carry, is mixed in a shuffle buffer, rendered with `tr.render`, and packed into ~128k-token steps until `--budget-tokens` is spent. Every run is used once. The held-out set is the fixed `dataset-windows/eval.jsonl`, and its teams never enter the stream. Cosine LR with 5% warmup is planned over the budget, with an eval every 5% of it. A resumable checkpoint and the stream position are saved every 100 steps, so `--resume` continues without repeating data. Checked with a fake-trainer end-to-end and resume test, and a render-only dry run on the real trainer ($0): stream windows average 22.9k rendered tokens (max 31.7k) and none were cut. Launch through `.agents/runtime/learning-env/stream.sh <run-name> [--budget-tokens 6e8] [--resume]`.

Visualiser in one command: `python visualise.py --model <ckpt_… | NAME@VERSION | base> --data <dataset dir>` takes held-out runs from `<dataset dir>/eval.jsonl`, one per team. On a windows build it shows whole long runs, every window in order; on the spec build it shows whole short traces. It mocks every tool call (sampled at temperature 1 by default) and writes a local HTML viewer, run by run and window by window, next to the real responses. About $0.30 per long run. The page embeds trace content, so it stays under `.agents/runtime/learning-env/viz/` and is never committed.

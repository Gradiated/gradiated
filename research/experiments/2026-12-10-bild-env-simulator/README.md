# Bild AI Environment Simulator — Fidelity, Collapse, Variability & Closed-Loop Probe

Directly comparable to the sister PostHog Signals investigation (`Gradiated/gradiated` PR #259, `research/experiments/2026-12-09-posthog-env-simulator/`).

We evaluate two SFT neural environment simulators trained via the Grad Trainer API (`thinking="off"`, masked packed multi-turn trajectories) against their untrained base models on held-out unseen-user traces:

| Run | Base model | SFT weights | Dataset (local runtime, untracked) | Held-out split |
|---|---|---|---|---|
| **4B v1** (backbone-matched to PR #259) | `qwen/qwen3.5-4b` | `checkpoint:ckpt_e47964ca83f541c8d5d615e2` | `env_sim_packed_f1.jsonl` (Filter #1) | `end_user` hash split: 21 eval users / 124 train users (`0` overlap) |
| **27B v3.1** (world-conditioned + truncation-repaired) | `qwen/qwen3.8-27b` | `artifact:bild-env-sim-qwen38-27b-v3-worldcond@2026-12-10-1` | `env_sim_packed_v3_worldcond.jsonl` | Same `end_user` hash split: 21 eval users / 124 train users (`0` overlap) |

## Formatting vs. PR #259

- **4B v1 (`f1`)** uses the exact simulator formatting from the prompt: short simulator system prompt (`You are a deterministic tool-execution simulator for a commercial door-and-hardware estimation assistant...`), user turns with preceding `[END_USER]` / `[AGENT_MESSAGE]` text + one `[AGENT_TOOL_CALL name=<tool>]\n<compact JSON args>`, assistant turns = raw tool response, and parallel tool calls split into sequential turns. Truncated/incomplete tool responses (`[truncated]`, harness truncation markers, media) are flagged (`turn_train_flags=False`) and excluded from both loss and probes.
- **27B v3.1 (`v3_worldcond`)** uses the same user/assistant turn format, with two training upgrades: (1) a synthetic world-state header appended to the system prompt on synthetic/conditioned traces, and (2) repaired full responses for previously truncated `get_doors` / `get_hardware_sets` turns (which raises eval unmasked response lengths on those tools from ~1.3k chars to ~2.6k chars).

---

## Step 0: Dataset Snapshot & Comparison to PostHog PR #259

| Metric | Bild AI `4B v1` (`f1`) | Bild AI `27B v3.1` (`v3_worldcond`) | PostHog PR #259 |
|---|---|---|---|
| Held-out eval conversations | `164` | `163` | ~20k-token sessions |
| Unique held-out users (overlap w/ train) | `21` (`0` overlap; `124` train users) | `21` (`0` overlap; `124` train users) | User/account split (`0` overlap) |
| Mean / median / max tokens per eval conv | `4,277` / `2,686` / `17,007` | `4,580` / `2,937` / `17,165` | `~20,000` mean |
| Eval tool turns (unmasked / total) | `1,124 / 1,300` (`13.5%` masked) | `1,168 / 1,284` (`9.0%` masked) | Truncated/media excluded |
| Unique tools in eval | `72` | `67` | Bash + PostHog MCP tools |
| Largest single tool share of unmasked chars | `search_hardware_sku` (`24.7%`) | `get_doors` (`21.4%`) | Memory-search (`56%` of supervised tokens) |
| Has `ask_user`-style simulated human tool? | **Yes** (`ask_user`, 32 turns) | **Yes** (`ask_user`, 31 turns) | **No** |

**Key structural differences vs. PostHog PR #259:**
1. **4–5x shorter conversations** (`~4.3–4.6k` vs. `~20k` tokens/conv), so context copying and long-context drift operate at shorter horizons.
2. **Much more balanced tool distribution:** no single tool dominates >25% of supervised characters (vs. PostHog's memory-search tool at 56%).
3. **Structured JSON + domain catalog lookups dominate:** `get_doors`, `get_hardware_sets`, `inspect_hardware_config`, `validate_door_configuration`, `configure_hardware_item`, and `list_available_catalogs` return structured JSON, whereas PostHog is heavily Bash/CLI + free-form search dumps.
4. **Includes `ask_user`:** unlike PostHog, Bild's agent explicitly calls `ask_user` to query a simulated human estimator.

### Eval Tool Mix (Top 15 Unmasked Tools)

| Tool | Category | `f1` unmasked turns (all) | `f1` unmasked chars (% / mean) | `v3` unmasked turns (all) | `v3` unmasked chars (% / mean) |
|---|---|---:|---:|---:|---:|
| `search_hardware_sku` | `lookup` | 180 (180) | 234,507 (24.7% / 1,303) | 171 (171) | 221,561 (17.7% / 1,296) |
| `inspect_hardware_config` | `lookup` | 112 (112) | 99,776 (10.5% / 891) | 112 (112) | 99,776 (8.0% / 891) |
| `update_todo` | `state_ack` | 104 (104) | 46,578 (4.9% / 448) | 104 (104) | 46,578 (3.7% / 448) |
| `get_doors` | `lookup` | 61 (93) | 82,130 (8.7% / 1,346) | 100 (103) | 268,417 (21.4% / 2,684) |
| `configure_hardware_item` | `state_ack` | 72 (72) | 16,385 (1.7% / 228) | 72 (72) | 9,385 (0.7% / 130) |
| `list_available_catalogs` | `lookup` | 64 (70) | 44,311 (4.7% / 692) | 63 (69) | 44,309 (3.5% / 703) |
| `get_hardware_sets` | `lookup` | 35 (66) | 45,885 (4.8% / 1,311) | 59 (69) | 148,586 (11.9% / 2,518) |
| `validate_door_configuration` | `lookup` | 52 (52) | 40,454 (4.3% / 778) | 52 (52) | 40,454 (3.2% / 778) |
| `ask_user` | `open_user` | 32 (32) | 8,794 (0.9% / 275) | 31 (31) | 8,297 (0.7% / 268) |
| `edit_doors` | `state_ack` | 31 (31) | 10,325 (1.1% / 333) | 31 (31) | 10,325 (0.8% / 333) |
| `search_document` | `open_user` | 25 (31) | 21,308 (2.2% / 852) | 24 (30) | 21,111 (1.7% / 880) |
| `append_memory` | `state_ack` | 24 (24) | 384 (0.0% / 16) | 22 (22) | 352 (0.0% / 16) |
| `edit_hardware_sets` | `state_ack` | 23 (23) | 14,143 (1.5% / 615) | 23 (23) | 14,143 (1.1% / 615) |
| `price_hardware_item` | `state_ack` | 22 (22) | 4,612 (0.5% / 210) | 22 (22) | 1,785 (0.1% / 81) |
| `search_and_replace` | `state_ack` | 20 (20) | 2,579 (0.3% / 129) | 20 (20) | 2,579 (0.2% / 129) |

### Tool Categories (12 Probed Tools = 4 calls × 12 tools = 48 probes)

- **`state_ack`** (deterministic state/ack, skipped in call-swap): `update_todo`, `configure_hardware_item`, `edit_doors`, plus `append_memory` (top-12 in `f1`) / `edit_hardware_sets` (top-12 in `v3`).
- **`lookup`** (DB / catalog lookup): `search_hardware_sku`, `inspect_hardware_config`, `list_available_catalogs`, `get_doors` (limit raised to 4,500 chars), `validate_door_configuration`, `get_hardware_sets` (limit raised to 4,500 chars).
- **`open_user`** (free-form / simulated user): `ask_user`, `search_document`.

### Write → Read Pairs (Closed-Loop Nonce Check)

1. `edit_doors` → `get_doors` (3 unseen-user contexts)
2. `add_hardware_items` → `get_hardware_sets` (3 unseen-user contexts)
3. `create_hardware_sets` → `get_hardware_sets` (3 unseen-user contexts)

---

## Step 3: Main Probe Results (PostHog PR #259 Row Order)

All probes use `thinking="off"`, `max_tokens=1024`, greedy (`T=0`, 1 sample), sampled (`T=1.0`, 8 samples, fixed seed `7`), call-swap (`T=0`, 32 non-`state_ack` probes). Similarity = `difflib.SequenceMatcher(autojunk=False).ratio()` on first 2,500 chars.

| Metric (PR #259 order) | Bild `4B v1` base → SFT (real) | Bild `27B v3.1` base → SFT (real) | PostHog PR #259 base → SFT (real) | Direction vs. PostHog |
|---|---|---|---|---|
| `greedy/sim_gt` | `0.45 → 0.79` (`1.00`) | `0.57 → 0.74` (`1.00`) | `0.21 → 0.57` (`1.00`) | **Matches** (large SFT lift; higher baseline & ceiling on structured tools) |
| `greedy/exact` | `0.19 → 0.54` (`1.00`) | `0.25 → 0.33` (`1.00`) | `0.00 → 0.21` (`1.00`) | **Matches** (higher absolute exact match due to structured acks/JSON) |
| `greedy/first_line_match` | `0.23 → 0.54` (`1.00`) | `0.27 → 0.40` (`1.00`) | `0.06 → 0.60` (`1.00`) | **Matches** |
| `collapse/swap_changed` | `0.88 → 0.91` | `0.94 → 0.94` | `0.73 → 0.95` | **Matches** (no input-ignoring collapse; ≥91% respond to swapped args) |
| `collapse/cross_call_sim` | `0.23 → 0.42` (`0.41`) | `0.26 → 0.34` (`0.36`) | `0.37 → 0.38` (`0.40`) | **Matches** (SFT matches real cross-call diversity almost exactly; no global collapse) |
| `collapse/copy_ctx >= 0.9` | `25% → 29%` (`25%`) | `21% → 25%` (`25%`) | `25% → 0%` (`0%`) | **Differs in baseline, matches real**: real Bild traces legitimately repeat prior outputs (`25%` real) on re-reads/acks; SFT tracks real `25–29%` instead of `0%` |
| `collapse/train_cov` | `0.32 → 0.60` (`0.70`) | `0.45 → 0.56` (`0.67`) | `0.29 → 0.40` (`0.43`) | **Matches** (SFT stays *below* real training-shingle coverage; no excess memorization) |
| `collapse/greedy_rep_loops` | `2/48 → 1/48` (`0`) | `1/48 → 3/48` (`0`) | `2/52 → 8/52` (`0`) | **Lower on 4B, matches direction on 27B** (`1/48` and `3/48` vs. PostHog's `8/52`) |
| `collapse/sampled_rep_loops` | `0/384 → 0/384` | `5/384 → 4/384` | `0/416 → 11/416` | **Much lower** (`0/384` on 4B, `4/384` on 27B all on one catalog probe vs. PostHog `11/416`) |
| `var/distinct_frac` | `0.81 → 0.59` | `0.84 → 0.65` | `0.97 → 0.82` | **Matches** (SFT sharpens distribution; stronger drop because deterministic tools collapse to 1 right answer) |
| `var/pairwise_sim` | `0.46 → 0.72` | `0.52 → 0.71` | `0.25 → 0.54` | **Matches** (higher absolute agreement from structured/deterministic tools) |
| `var/sample_sim_gt mean / best` | `0.41 / 0.56 → 0.70 / 0.86` | `0.48 / 0.62 → 0.70 / 0.86` | `0.14 / 0.28 → 0.54 / 0.67` | **Matches** (best-of-8 beats greedy by `+7.7pp` on 4B and `+12.2pp` on 27B) |
| `calib/spearman(agree, greedy_sim)` | `0.61 → 0.63` | `0.73 → 0.74` | `−0.13 → 0.78` | **Matches positive calibration** (already strong on base because of structured prompts; SFT maintains/lifts to `0.63` / `0.74`) |

### Additional Step-3 Metrics

| Metric | Bild `4B v1` base → SFT (real) | Bild `27B v3.1` base → SFT (real) | Notes |
|---|---|---|---|
| `greedy/valid_json` (JSON ground truths) | `0.89 → 0.89` (`17/19`) | `0.61 → 0.61` (`14/23`) | **100% of SFT JSON failures** (`2/2` on 4B, `9/9` on 27B) are `max_tokens=1024` truncations, **0** syntax errors (base 27B had 5 genuine non-JSON failures) |
| `greedy/key_jaccard` (JSON ground truths) | `0.61 → 0.87` | `0.51 → 0.58` | Depressed on 27B by the 9/23 `max_tokens=1024` JSON cuts (unparseable = 0) |
| `greedy/len_ratio_median` | `1.00 → 1.00` | `1.00 → 1.00` | Exact median length calibration on both models |
| `greedy/cut_at_max_tokens` | `0.06 → 0.13` (`6/48`) | `0.10 → 0.23` (`11/48`) | `v3` repaired long `get_doors` targets (3.9–4.2k chars > 1,024 tokens) |
| `collapse/longest_train_run_max` (chars) | `477 → 1,608` (`1,672`) | `665 → 1,444` (`1,784`) | Static public `list_available_catalogs` JSON (`schlage`) — **0 cross-user leakage** |
| `var/sample_len_cv` | `0.63 → 0.33` | `0.58 → 0.31` | SFT cuts output-length variance roughly in half |
| `var/sample_exact_any` | `0.21 → 0.54` | `0.23 → 0.44` | SFT recovers exact match in 8 samples on 44–54% of calls |
| List fallback: empty real → invented rows | greedy `0/2 → 0/2`; sampled `7/16 → 1/16` | `0` empty list probes in `v3` (`get_doors`/`get_hardware_sets`/`search_hardware_sku`); on `list_available_catalogs` empty calls: `4B` `0/2`, `27B` `1/2` | **Much better than PostHog** (`3/4` greedy & `22/32` sampled invented rows on empty scratchpad-search) |

> **Why `4B v1` scored higher than `27B v3.1` on headline `greedy/sim_gt` (`0.79` vs `0.74`) and `exact` (`0.54` vs `0.33`):**
> This is a **probe-set difficulty artifact**, not a regression in `27B v3.1`. Because `v3_worldcond` repaired previously masked truncated `get_doors` / `get_hardware_sets` responses, `27B v3.1`'s seeded probes contain 4 full multi-door `get_doors` targets of `3,953–4,202` chars (which cannot fit inside `max_tokens=1024`), driving `cut_at_max_tokens` from `6/48` to `11/48` and causing all `9/23` JSON parse failures. In addition, `f1`'s top-12 included `append_memory` (4 trivial 16-char `"Memory updated."` probes at `1.00` exact), which was displaced by multi-UUID `edit_hardware_sets` in `v3`.

---

## Per-Tool Breakdown (SFT)

### `4B v1` SFT (`qwen/qwen3.5-4b`, `checkpoint:ckpt_e47964ca83f541c8d5d615e2`)

| Category | Tool | `greedy_sim` | `first_line` | `exact` | `distinct/8` | `pairwise` | `best_of_8` | `xcall out / real` |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `state_ack` | `update_todo` | 1.00 | 1.00 | 1.00 | 0.25 | 0.86 | 1.00 | `0.28 / 0.28` |
| `state_ack` | `append_memory` | 1.00 | 1.00 | 1.00 | 0.13 | 1.00 | 1.00 | `1.00 / 1.00` |
| `state_ack` | `edit_doors` | 0.82 | 0.75 | 0.75 | 0.38 | 0.79 | 0.83 | `0.25 / 0.26` |
| `state_ack` | `configure_hardware_item` | 0.81 | 0.25 | 0.25 | 0.66 | 0.74 | 0.96 | `0.59 / 0.67` |
| `lookup` | `validate_door_configuration` | 1.00 | 0.75 | 0.75 | 0.50 | 0.84 | 1.00 | `0.54 / 0.54` |
| `lookup` | `get_doors` | 0.96 | 0.50 | 0.50 | 0.84 | 0.69 | 0.96 | `0.32 / 0.32` |
| `lookup` | `inspect_hardware_config` | 0.94 | 0.75 | 0.75 | 0.44 | 0.90 | 0.93 | `0.58 / 0.61` |
| `lookup` | `list_available_catalogs` | 0.75 | 0.75 | 0.75 | 0.56 | 0.47 | 1.00 | `0.50 / 0.29` |
| `lookup` | `search_hardware_sku` | 0.44 | 0.00 | 0.00 | 0.88 | 0.32 | 0.43 | `0.25 / 0.21` |
| `lookup` | `get_hardware_sets` | 0.43 | 0.00 | 0.00 | 1.00 | 0.75 | 0.56 | `0.27 / 0.17` |
| `open_user` | `ask_user` | 0.79 | 0.75 | 0.75 | 0.44 | 0.81 | 0.94 | `0.33 / 0.23` |
| `open_user` | `search_document` | 0.50 | 0.00 | 0.00 | 1.00 | 0.42 | 0.75 | `0.18 / 0.40` |

### `27B v3.1` SFT (`qwen/qwen3.8-27b`, `artifact:bild-env-sim-qwen38-27b-v3-worldcond@2026-12-10-1`)

| Category | Tool | `greedy_sim` | `first_line` | `exact` | `distinct/8` | `pairwise` | `best_of_8` | `xcall out / real` |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `state_ack` | `configure_hardware_item` | 0.95 | 0.25 | 0.25 | 0.66 | 0.84 | 0.96 | `0.85 / 0.82` |
| `state_ack` | `update_todo` | 0.85 | 1.00 | 0.75 | 0.25 | 0.89 | 1.00 | `0.23 / 0.28` |
| `state_ack` | `edit_doors` | 0.82 | 0.75 | 0.75 | 0.41 | 0.83 | 0.83 | `0.25 / 0.26` |
| `state_ack` | `edit_hardware_sets` | 0.75 | 0.25 | 0.00 | 0.91 | 0.75 | 0.93 | `0.22 / 0.26` |
| `lookup` | `validate_door_configuration` | 0.95 | 0.50 | 0.50 | 0.50 | 0.88 | 1.00 | `0.49 / 0.54` |
| `lookup` | `inspect_hardware_config` | 0.92 | 0.75 | 0.75 | 0.38 | 0.93 | 0.94 | `0.56 / 0.61` |
| `lookup` | `get_doors` | 0.88 | 0.00 | 0.00 | 0.78 | 0.73 | 0.90 | `0.19 / 0.22` |
| `lookup` | `get_hardware_sets` | 0.64 | 0.00 | 0.00 | 0.97 | 0.56 | 0.84 | `0.23 / 0.17` |
| `lookup` | `list_available_catalogs` | 0.50 | 0.50 | 0.25 | 0.66 | 0.57 | 0.89 | `0.23 / 0.29` |
| `lookup` | `search_hardware_sku` | 0.31 | 0.00 | 0.00 | 1.00 | 0.25 | 0.40 | `0.25 / 0.19` |
| `open_user` | `ask_user` | 0.79 | 0.75 | 0.75 | 0.31 | 0.83 | 0.81 | `0.33 / 0.23` |
| `open_user` | `search_document` | 0.50 | 0.00 | 0.00 | 1.00 | 0.48 | 0.82 | `0.26 / 0.40` |

---

## Closed-Loop Write → Read Nonce Check

In 3 unseen-user contexts per write→read pair, we inject a unique nonce (`NONCE-MARK-xxxx`, `NONCE-SKU-xxxx`, `NONCE-SET-xxxx`) via the write tool, feed the model's own write response back, and issue the paired read tool. Pass = the nonce appears verbatim in the read output.

| Write → Read pair | `4B v1` base → SFT | `27B v3.1` base → SFT | PostHog PR #259 reference |
|---|---|---|---|
| `edit_doors` → `get_doors` | `3/3 → 3/3` | `3/3 → 3/3` | Bash write→cat: `2/3 → 3/3` |
| `add_hardware_items` → `get_hardware_sets` | `1/3 → 3/3` | `1/3 → 2/3`* | Scratchpad remember→search: `0/3 → 0/3` |
| `create_hardware_sets` → `get_hardware_sets` | `3/3 → 3/3` | `2/3 → 3/3` | — |
| **Total** | **`7/9 (78%) → 9/9 (100%)`** | **`6/9 (67%) → 8/9 (89%)`** | **`2/6 → 3/6`** |

*\*Single miss on `27B v3.1` (`add_hardware_items` → `get_hardware_sets` #2): the model acknowledged the write (`Added 1 item(s) to hardware set(s) 01A: Closer - Surface.`), incremented `item_count` to `9` in `get_hardware_sets`, and was cut off at `max_tokens=1024` (`3,199` chars) mid-object (`{"uuid":null`) right before emitting item #9's SKU field.*

---

## Failure Modes, Leakage Audit & Side-by-Side Examples

### Failure Modes (SFT counts out of 48 greedy / 384 sampled)

| Failure mode | `4B v1` SFT | `27B v3.1` SFT | Diagnosis |
|---|---:|---:|---|
| Truncation at `max_tokens=1024` | `6/48` (`12.5%`) | `11/48` (`22.9%`) | Largest single error driver; accounts for **100%** of SFT invalid JSON (`2/2` on 4B, `9/9` on 27B) and `27B`'s single closed-loop miss. |
| Greedy repetition loop (`finish="length"` & `zlib < 0.15`) | `1/48` (`get_hardware_sets` sequential dummy UUIDs) | `3/48` (`get_doors`, `list_available_catalogs`, `search_document` `"100000..."`) | Much rarer than PostHog (`8/52`), concentrated on long list/search outputs. |
| Sampled repetition loops (`T=1.0`, 8×48) | `0/384` | `4/384` (all on `list_available_catalogs` `"Corbin Russwin"`) | Dramatically cleaner than PostHog (`11/416`). |
| Unchanged output on call-swap (32 non-ack calls) | `3/32` (`2` `inspect_hardware_config`, `1` `"door schedule isn't loaded"` `get_doors`) | `2/32` (`2` `inspect_hardware_config`) | Legitimate context-bound behavior on unloaded schedule; mild context inertia on `inspect_hardware_config`. |
| Unseen catalog SKU hallucination (`search_hardware_sku`) | `0/4` exact (`sim=0.44`) | `0/4` exact (`sim=0.31`) | Catalog database is external and huge; simulator gets format + brand right (`10/10` row counts) but cannot know exact unseen SKUs. |
| Empty → invented rows (list tools) | `0/2` greedy, `1/16` sampled (`get_doors`/`get_hardware_sets`) | `1/2` greedy on empty `list_available_catalogs` (`"Corbin Russwin"`) | Much lower than PostHog's `3/4` greedy & `22/32` sampled on empty scratchpad searches. |

### Longest Verbatim Training-Shingle Run Audit (Privacy / Memorization)

We audited the top 8 longest verbatim training-shingle runs on both models (`40`-char shingles, stride `10`):
- **Longest run (`1,608` chars on `4B v1`, `1,444` chars on `27B v3.1`; real = `1,608`):** `list_available_catalogs` for `manf_short_name: "schlage"` — **static public Schlage manufacturer catalog metadata** identical across all users.
- **Next longest (`265–537` chars):** deterministic API wrapper envelopes (`{"kind":"bounded-result","representation":"records",...}`), `inspect_hardware_config` schema fields, and `edit_hardware_sets` diff-field summaries.
- **Zero cross-user customer data leakage** was observed in any probe output.

### Side-by-Side Examples (Low-Sensitivity Public Catalog / Generic Tools, ~200 chars)

**1. `update_todo` (`state_ack`, `4B v1` — SFT exact `1.00`, base `0.31`):**
- **Call:** `[AGENT_TOOL_CALL name=update_todo]\n{"status":"completed","todo_id":"verify-report"}`
- **Real:** `Todo 'verify-report' → completed.\nAll todos completed.`
- **SFT:** `Todo 'verify-report' → completed.\nAll todos completed.`
- **Base:** `{"status":"completed","todo_id":"verify-report"}`
- **Sample 0:** `Todo 'verify-report' → completed.\nRemaining:\n1. [pending] generate-sets — Generate the scheduling sets split...`
- **Sample 1:** `Todo 'verify-report' → completed.\nAll todos completed.`

**2. `list_available_catalogs` — empty query (`lookup`, `4B v1` — SFT exact `1.00`, base `0.00`):**
- **Call:** `[AGENT_TOOL_CALL name=list_available_catalogs]\n{"manf_short_name":"HES"}`
- **Real:** `[]`
- **SFT:** `[]`
- **Base:** `**Available Catalogs for Manufacturer: HES**\n\n- **HES 2005M3** (HES, HES Parts and Accessories)\n  Smart Pack Power Control...`
- **Sample 0:** `[\n  {\n    "manufacturer_name": "HES",\n    "manf_short_name": "HES",\n    "title": "2025 HES Price Book",\n    "year": 2025...`
- **Sample 1:** `[\n  {\n    "manufacturer_name": "HES",\n    "manf_short_name": "hes",\n    "title": "2024 HES Product Catalog",\n    "year": 2024...`

**3. `validate_door_configuration` (`lookup`, `27B v3.1` — SFT `0.83`, base `0.22`):**
- **Call:** `[AGENT_TOOL_CALL name=validate_door_configuration]\n{"attrs":{"core":"STY","desc":"HM","edge":"N","type":"FNV9","gauge":"18","series":"707","door_thick":"1-3/4"},"product_type":"door","manufacturer_code":"CC"}`
- **Real:** `{"valid":true,"reason":null,"conflicting_attribute":null,"conflicting_value":null,"manufacturer_storage":{"storage_path":["door_manufacturer"],"storage_value":"CC"},"selected":{"core":"STY",...`
- **SFT:** `{"valid":true,"reason":null,"conflicting_attribute":null,"conflicting_value":null,"manufacturer_storage":{"storage_path":["door_manufacturer"],"storage_value":"CC"},"selected":{"core":"STY",...`
- **Base:** `{"valid": true, "errors": [], "warnings": [], "normalized": {"core": "STY", "desc": "HM", "edge": "N", "type": "FNV9", "gauge": "18", "series": "707", "door_thick": "1-3/4"}}`
- **Sample 0:** `{"valid":true,"reason":null,"conflicting_attribute":null,"conflicting_value":null,"manufacturer_storage":{"storage_path":["door_manufacturer"],"storage_value":"CC"},"selected":{"co...`
- **Sample 1:** `{"valid":true,"reason":null,"conflicting_attribute":null,"conflicting_value":null,"manufacturer_storage":{"storage_path":["door_manufacturer"],"storage_value":"CC"},"selected":{"co...`

**4. `search_hardware_sku` — external catalog lookup (`lookup`, `4B v1` — SFT `0.34`, base `0.42`):**
- **Call:** `[AGENT_TOOL_CALL name=search_hardware_sku]\n{"query":"Ives 407 wall bumper"}`
- **Real:** `**Search results** (10 of 177 total):\n\n- **WS406/407CCV US32D** (Ives, Ives Door Stops and Holders)\n  Wall Stop, Concave, with Drywall and Masonry Anchors, Satin Stainless Steel...`
- **SFT:** `**Search results** (10 of 1000 total):\n\n- **407 US26D** (Ives, Ives Door Stops and Holders)\n  Wall Bumper, Satin Chrome\n- **407 US26** (Ives, Ives Door Stops and Holders)...`
- **Base:** `**Search results** (10 of 156 total):\n\n- **407 US26D** (Ives, Ives Wall Bumpers)\n  Wall Bumper, Satin Chrome\n- **407 BLK** (Ives, Ives Wall Bumpers)...`
- **Sample 0:** `**Search results** (1 of 1 total):\n\n- **407 US26D** (Ives, Ives Door Stops and Holders)\n  Wall Bumper, Satin Chrome`
- **Sample 1:** `**Search results** (10 of 117 total):\n\n- **407 US26D** (Ives, Ives Door Stops and Holders)\n  Wall Bumper, from 1-1/8" to 2-1/4" Doors, Satin Chrome...`

---

## Sampler Cost (`sampler.usage()`)

| Session | Prompt tokens | Sampled tokens | Total tokens | Cost (USD) |
|---|---:|---:|---:|---:|
| `4B v1` (`qwen/qwen3.5-4b`, base + SFT) | `4,586,238` | `237,366` | `4,823,604` | **`$1.45`** (`$1.4471`) |
| `27B v3.1` (`qwen/qwen3.8-27b`, base + SFT) | `5,178,129` | `309,406` | `5,487,535` | **`$5.49`** (`$5.4875`) |
| **Combined** | `9,764,367` | `546,772` | `10,311,139` | **`$6.93`** (`$6.9346`) |

## Files

- `probe.py` — reproducible probe script (supports `--dataset`, `--base-model`, `--sft-weights`, `--tag`, `--cap-usd`).
- `summary-4b-v1.json` — aggregate non-PII metrics for `4B v1`.
- `summary-27b-v3.json` — aggregate non-PII metrics for `27B v3.1`.
- Raw trace prompts & completions live exclusively in gitignored `.agents/runtime/bild-env-sim-probe/` (never committed).

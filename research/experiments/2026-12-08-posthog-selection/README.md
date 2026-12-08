# PostHog frontend test selection

Given a public PostHog PR diff, the selector produces a sorted list of frontend Jest files to execute. The research question is whether a model below one billion parameters can match or exceed zero-shot Astra at the same execution budget. See [measured results](RESULTS.md) and the [evaluation contract](CAMPAIGN.md).

The frozen 137M model selected a failing file on 17 of 18 fresh CI-identified changes at a 1% budget. All-file zero-shot Astra caught 18 of 18. On a separate sample of four October repair-parent PRs, the counts were 1 of 4 and 4 of 4. On three fresh heads from one stack, both methods missed the same assertion at 1%. The end-to-end finalist CLI took 79 seconds at the median across nine successive PRs after its first cold run. [Full results](RESULTS.md), [timing protocol](focused_cli_latency.json)

The primary metric asks whether the first 1% of all eligible test files contains at least one reproducible failure on a change known to have such a failure. The number of selected files is the integer part of the budget fraction times the commit's full inventory, with a minimum of one. The retrospective cohort consists of 66 failing changes with one to five unedited failing files. It does not estimate failures per typical PR or actual CI wall-clock savings.

The public metadata census recovered 265,744 distinct frontend PR workflow runs across its all-conclusion and failure-only passes, including 20,656 failed runs. The all-conclusion pass returned 263,554 of 323,633 publicly reported run IDs (81.4%). GitHub returned records beginning in February 2026 despite the workflow having been created in 2020. The main selector trained on 203 June–September changes with replay-confirmed file failures. The original five frontend metadata archives contain 43,958 distinct workflow runs on 238 dates. The separate workflow-lifetime census queried the public frontend PR workflow from its creation in August 2020 through December 8, 2026 at 04:00 UTC. Training used file-level outcomes verified by executing candidate tests. A stratified audit found explicitly named failing Jest files in 2 of 88 failed workflow runs. [Workflow census](workflow_census_results.json), [archive coverage](ci_history_inventory.json), [native label availability](annotation_log_recovery_results.json)

See the [zero-shot Luna and Terra comparison](RESULTS.md#zero-shot-luna-and-terra-on-the-original-66-changes) for all 66 retrospective changes. The [runner](run_zero_shot_reference.sh) accepts a model ID and the existing replay data directory. With the gateway and credentials set in the environment, run it once for each model, then run [the paired scorer](zero_shot_model_report.py) on the completed rank folders. The machine-readable results include change catch, failing-file recall, paired intervals, and token usage at the measured stages.

## Reproducing the first fine-tune

The tracked [replay manifest](replay_manifest.json) contains public PR and merge-base SHAs, changed source paths, failing paths, candidate universes, and the original sampled training paths. Training and evaluation require access to the historical PR commit objects. A checkout of the current default branch alone can lack them. Supply the historical PostHog repository as the first argument.

```bash
python unpack_manifest.py /path/to/posthog work/train --split pointwise
python unpack_manifest.py /path/to/posthog work/october --split october
python unpack_manifest.py /path/to/posthog work/retro --split retrospective
torchrun --standalone --nproc-per-node 8 train_pointwise.py work/train work/adapters --epochs 2 --batch 64
python merge_adapter.py Qwen/Qwen3-Reranker-0.6B work/adapters/epoch-1 work/merged
python score_pairs.py work/retro/inputs work/scores --model work/merged --qwen --batch 96
python compare.py work/retro/cases.json work/metrics.json qwen=work/scores
```

The original reranker revision was `e61197ed45024b0ed8a2d74b80b4d909f1255473`. Resolve that Hugging Face revision to a local path and supply it to both training and merging for a pinned run. The GPU environment used PyTorch 2.10.0+cu130, Transformers 4.57.6 and PEFT 0.22.0. CPU feature and analysis programs use NumPy, SciPy, scikit-learn and LightGBM. The Astra control uses the Requests package and an authorized gateway with the `gpt-6.2-astra` model.

`score_pairs.py` writes one JSON file per PR with aligned `paths`, `scores` and elapsed seconds. Sort by descending score and take the requested count. `compare.py` uses a fixed per-SHA random seed for tied scores and resamples whole branches for confidence intervals. The checkpoint identity is in [artifacts.json](artifacts.json).

[October controls](october_reference.json), [retrospective controls](retrospective_reference.json), [history fusion](history_fusion.json), [portable lexical trees](portable_tree.json), [hard-negative checkpoint selection](listwise_selection.json), and [two-view development selection](multiview_development.json) give the measured counts. The full campaign and fresh replay outcomes are in [the results](RESULTS.md).

## Frozen dependency model

The 151,741-byte [dependency tree](dependency_tree.txt) ranks the complete eligible inventory using lexical overlap and the import graph at the PR revision. Training and model selection precede the fresh outcomes. Its locked identity and inclusion rules are in [the confirmation record](dependency_tree_lock.json). The [paired retrospective comparison](dependency_tree_vs_astra.json) reports 56 of 66 failing changes at a 1% budget versus 52 for code-aware Astra.

After reconstructing the retrospective inputs with the command above, run the following from this experiment directory.

```bash
python dependency.py /path/to/posthog work/retro work/graph
python score_tree.py work/retro/inputs work/graph dependency_tree.txt work/tree-scores
python compare.py work/retro/cases.json work/tree-metrics.json tree=work/tree-scores
```

Per-file coverage is cached only from mainline revisions predating the evaluation split. Fresh reports distinguish newly dated CI failures, independently reserved historical CI heads and PRs sampled by a later edit to a test. No new PR labels are used to choose the frozen model.

## Untuned graph and stronger comparisons

The untuned symbol diffusion rule ranks test files by import evidence from the changed code. It costs no model inference and caught 56 of 66 retrospective changes at 1%. A two-pass Astra control combined with exactly that evidence reached 58 of 66. The 32-member learned tree ensemble reached 57 of 66. [Untuned graph measurements](heuristic_retrospective.json), [graph-aware Astra comparison](astra_graph_fusion_retro.json), and [ensemble development and retrospective results](graph_bag_metrics.json) contain the counts at all three budgets. The all-file code-reading Astra prompt and its October selection are fixed in the [all-code control record](astra_allcode_lock.json).

## Complete-file encoders and strict replay

The bi-encoder scores every eligible test file. It caches the full test source in windows by path and Git blob. For a new PR it embeds the compact query, changed paths and source-diff windows, compares them with all cached test windows, and emits one score per file. The 137M learned query encoder uses a frozen document encoder and a 442,368-parameter adapter. Its replay-trained graph blend caught 58 / 66 / 66 retrospective changes at 1% / 5% / 10%. The CPU mixture caught 59 / 62 / 65 and the coverage-aware zero-shot Astra control caught 59 / 64 / 65. All 88 historical positive files were independently rechecked under the stricter assertion protocol. [Full measurements and label checks](RESULTS.md)

## Select tests for a PR

Run this from the experiment directory with a Python environment containing NumPy, SciPy and LightGBM. The shipped selector uses the checked-out PostHog head, computes the merge base with the target branch, asks the installed frontend Jest runner for its inventory, and prints the selected repository-relative paths in score order.

```bash
python select_tests.py --repo /path/to/posthog --base origin/master --percent 1 --paths-only
```

Omit `--paths-only` for JSON including the inventory count and selected paths. Add `--scores` to include every file's score. For an older head, pass `--head SHA --inventory jest-paths.json` with that revision's Jest inventory. On one retrospective change this command reproduced all 3,984 frozen scores and selected 39 files in 17.1 seconds with local Git objects and a supplied inventory.

For the coverage-aware CPU ensemble, download and extract the `retrieval_and_coverage_models` archive in [artifacts.json](artifacts.json). This option also requires scikit-learn, tree-sitter, tree-sitter-typescript and tree-sitter-javascript. Pass the original CI day and branch identity when reproducing an old prediction.

```bash
python select_tests.py --repo /path/to/posthog --base origin/master --model cpu \
  --artifacts /path/to/extracted/archive --percent 1 --paths-only
```

On the same 3,984-file PR, preparing the cold CPU features and scoring took 89.2 seconds. It reproduced the retrospective top 39 files in order. Two adjacent ranks below position 2,600 exchanged places on the cold run.

For the 137M portfolio, supply the pinned CodeRankEmbed base at revision `3c4b60807d71f79b43f3c4363786d9493691f8b1`. The base-weight hash is checked before use. This variant needs a CUDA GPU, PyTorch, Transformers, PEFT and einops in addition to the CPU dependencies. The cache holds content-keyed parses and reusable test-document windows. Each invocation computes the PR query and emits the ranked repository paths.

```bash
python select_tests.py --repo /path/to/posthog --base origin/master --percent 1 \
  --model portfolio-focused --encoder /models/CodeRankEmbed --artifacts /path/to/extracted/archive \
  --cache /path/to/selector-cache --paths-only
```

Use `--model portfolio-replay` for the encoder initialized directly on failure replays. The weakly initialized portfolio matched all 398 benchmark rank positions through 10% on the 3,984-file verification change, including the first 39 in order. With the original CLI caching only the document embeddings, this took 416 seconds cold and 211 seconds on the same PR with an indexed corpus under concurrent campaign load. Cross-PR timing with persistent parser caches is measured separately. [CLI verification](portfolio_cli_verification.json)

The example uses the frozen failure-focused query adapter. Extract the `structural_hard_negative_adapters` archive alongside the main retrieval archive and use a CUDA-capable PyTorch environment for this command. Use `--model portfolio` to reproduce the co-edit-initialized selector. The same supplement supplies `--model portfolio-graph`. For `--model portfolio-large`, extract `large_warm_adapter`. The fitted allocations and code encoder are revision-specific. Every option supports `--paths-only` for a runnable shortlist and `--scores` for every candidate in order. Across ten verified PRs, the co-edit-initialized CLI exactly reproduced its offline top 1%. [Cross-PR timings](cli_cross_pr_latency.json), [focused selector verification](focused_cli_verification.json), [artifact hashes](artifacts.json)

A measured CLI example shows the exact input source paths and the 32 test paths it returned on a historical change that removed the Today home composer flag. The known failing file was ranked first. [Example input and selected paths](selection_example.json)

Use `--model portfolio-trace` with the focused model artifacts to run the secondary selector frozen at 05:12 Berlin. It combines the focused model with exact import and prior passing coverage ranks at equal weight. Only the focused model and its usual structural inputs are needed at inference. The selected rule omits the experimental semantic trace index. [Challenger decision](challenger_lock.json), [CLI verification](trace_cli_verification.json)

The edited-line challenger uses the same cached test embeddings. Extract the additional `edited_line_adapter` archive and pass `--model portfolio-diff-edits`. Its checkpoint was selected on September changes and frozen before the stacked-PR comparison. [Challenger lock](diff_edits_lock.json), [artifact hashes](artifacts.json)

For a short account of the fixed models, failure definition, missing data and measured timings, see the [final comparison](RESULTS.md). The [artifact index](artifacts.json) contains the cloud locations and SHA-256 digests. The [matched budget curves](final_budget_curve.png) show how the number of failures found changes as the number of runnable files increases.

The [live PR example](focused_selection_example.json) contains all 31 paths emitted by the frozen model from a 3,115-file Jest inventory, in execution-priority order.

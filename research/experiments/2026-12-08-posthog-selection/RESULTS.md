# PostHog frontend test-selection results

**The frozen 137M selector caught 17 of 18 fresh CI-identified regressions when allowed to run 1% of the frontend Jest files. Untuned all-file Astra caught 18 of 18.** The 18 changes came from 13 PRs outside training and earlier evaluation branches. On a separate set of four October PRs identified through later test repairs, the same selector caught 1 of 4 and Astra caught 4 of 4. On both samples, the 1% cutoff was applied to the same historical inventory for both selectors. [Fresh CI comparison](initial_matched_ci.json), [October repair-parent comparison](initial_matched_repairs.json)

| Evaluation sample | Confirmed failing changes | 137M at 1% / 5% / 10% | Untuned all-file Astra at 1% / 5% / 10% |
| --- | ---: | ---: | ---: |
| November–December retrospective | 66 | 58 / 65 / 66 | 58 / 64 / 66 |
| Fresh CI failures, 13 PRs | 18 | 17 / 17 / 17 | 18 / 18 / 18 |
| October repair parents | 4 | 1 / 3 / 4 | 4 / 4 / 4 |
| Independent frontend-specific repair parents | 2 | 2 / 2 / 2 | 2 / 2 / 2 |
| Independent broad repair parents, 96 screened | 1 | 0 / 0 / 0 | 0 / 0 / 0 |
| Overnight stacked PRs, one connected stack | 3 | 0 / 0 / 0 | 0 / 0 / 1 |

The last three heads all shared a merge base and reproduced the same failing GitHub sign-in assertion three times each. Every base repeat passed. Both small selectors missed this test on all three heads even at 10%; Astra caught it on one at 10%. All three rankings from each method were archived before opening. The stack is one correlated failure pattern. [Stacked comparison](stacked_ci_results.json), [assertion and rank audit](stacked_assertion_audit.json), [preopening verification](stacked_opening_verification.json)

The model and reference methods were fixed before the first release. All 18 small-model rankings and 10 of 18 all-file Astra rankings were on disk at that release; the remaining eight Astra rankings used the same pre-CI inputs and frozen prompt after release. For the three failing PRs identified at the independent second opening, preopening archives held all three small-model and two-pass Astra rankings and one all-file Astra ranking. Exact SHA-256 commitments identify the covered predictions. [Original lock](finalist_lock.json), [follow-on checkpoint](followon_opening_verification.json)

Counts represent changes where the selected files contained at least one reproducible, unchanged failing suite. Initial eligibility required two head failures and a passing merge-base run. A later three-head/three-base audit reproduced 30 of 31 files, including all initial CI and October repair-parent files. The single broad repair-parent failure was intermittent at the head. [Alternating-revision audit](alternating_revision_results.json)

Selecting one registered head per PR by hash before inspecting outcomes leaves 13 positive CI heads. The model caught 12/13 and Astra caught 13/13. The nine heads on newly created PRs were caught by both selectors; the model's miss came from the independent historical CI reserve. [Head and PR counts](initial_matched_ci.json)

The frozen selector ties all-file Astra at the primary budget on the retrospective panel. Each caught three changes the other missed. A co-edit-initialized variant reached 61/66 there, versus 58/66 for all-file Astra and 59/66 for two-pass coverage-aware Astra. The 95% paired interval for its advantage over all-file Astra spans −1.5 to +11.6 percentage points. The held-out CI and repair-parent results do not establish that the trained model beats Astra. Untuned import diffusion alone caught 17/18 on the fresh CI sample. [Retrospective results](retrospective_sharded_comparison.json), [structural attribution](initial_attribution.json), [prospective selection decision](finalist_lock.json)

![Paired comparison of the 137M model and all-file Astra at 1%](confirmation_results.png)

**What 1% buys.** The allowance is the integer part of 1% of every historical frontend Jest file enumerated at the PR head, with a minimum of one. In the 18 fresh CI changes, this was 24–40 files per change (median 37), or 630 file runs across 63,812 eligible file/change pairs. PostHog already filters CI; its native rule selected 33,155 of 60,889 file/change pairs on the 17 fresh heads with comparable native selections. It caught the known failure on all 17, versus 16 for the 1% selector on those heads. [Native comparison](initial_attribution.json), [actual frozen-selector output](focused_selection_example.json)

**Model and latency.** The selector reads the eligible source diff, changed paths and compact change context. It compares all query windows against cached embeddings of the full test files and combines those ranks with fitted structural evidence, including imports and earlier coverage. The complete CLI took 177 seconds on the first cold PR, then 79 seconds median and 87 seconds p95 across nine more on a B300 with a supplied Jest inventory. Once test embeddings and tokenized queries are resident on GPU, the neural score alone takes 84 ms median. The sharded zero-shot control reads an excerpt of every test, uses the same structural evidence, and consumed a median of 483,176 reported tokens in 27 responses per retrospective change. [CLI measurements](focused_cli_latency.json), [component costs](inference_costs.json), [CPU query timings](cpu_query_sequential_results.json)

**What fine-tuning added.** A later 137M edited-line challenger caught 61/66 retrospectively at 1%, versus 58/66 for Astra. It matched the original model on the already opened natural panels. With the structural allocation held fixed, even a stock 137M encoder reached 60/66 by reading edited lines only. The controlled comparison attributes much of the gain to the inference text and its combination with the structural ranks. [Matched training ablation](adapter_view_results.json), [challenger comparison](diff_challenger_results.json)

**How much CI history was available.** The public metadata census recovered 265,744 distinct frontend PR workflow runs across its all-conclusion and failure-only passes, including 20,656 failed runs. The all-conclusion pass returned 263,554 of 323,633 publicly reported run IDs (81.4%). GitHub returned records beginning in February 2026 despite the workflow having been created in 2020. The main selector trained on 203 June–September changes with replay-confirmed file failures. [Workflow census](workflow_census_results.json), [first cutoff](workflow_census_first_cutoff.json), [archive checksums](artifacts.json)

**The small language-model trials.** We scored every test file with the 149.6M GTE cross-encoder and fine-tuned a 596M Qwen reranker. At 1% on the 66 retrospective changes, GTE caught 33, stock Qwen caught 36, and fine-tuned Qwen caught 42. The specialist 137M code encoder combined with structural features caught 58. These use the same test-execution allowance. [GTE full-file measurement](gte_window_metrics.json), [Qwen and portfolio ranking reconstruction](historical_export_audit.json)

**Actual test time.** On four paired historical Jest runs, the frozen selector plus test execution was faster on the three PRs where PostHog's native selection was broad. Native was faster on the PR where it selected only three suites. All known selected failures recurred in both arms. [Paired wall times](focused_jest_wall_time.json)

## 00:28 Berlin — Qwen LoRA holdout

The October-selected first epoch trained on 203 earlier changes with 263 positive files. It scored every one of 233,877 file/change pairs in the 66-case retrospective set. At 1%, 5% and 10% it caught 42, 59 and 60 changes. Stock Qwen caught 36, 57 and 61. The paired branch-bootstrap interval for the 1% lift spans −1.5 to +19.7 percentage points. Median merged-model scoring time was 19.1 seconds per change. Full case data and adapter are in the qwen-ft runtime. Fresh evaluation and Astra remain outstanding at this entry.

## 00:47 Berlin — measured controls and candidate selection

Each cell counts failing changes caught. Budgets use the historical entire frontend Jest inventory for each change. These 66 changes were already inspected in prior research.

| Method | October, 1% / 5% / 10% (16) | Retrospective, 1% / 5% / 10% (66) |
| --- | --- | --- |
| Zero-shot Astra, diff and full path list | 13 / 16 / 16 | 48 / 56 / 61 |
| Zero-shot Astra, second pass with test code | 14 / 16 / 16 | 52 / 56 / 61 |
| Qwen pointwise LoRA | 11 / 16 / 16 | 42 / 59 / 60 |
| Qwen with history trees | 13 / 16 / 16 | 48 / 59 / 60 |
| Qwen with portable lexical trees | 13 / 16 / 16 | 47 / 59 / 59 |
| Qwen, model-mined listwise negatives, epoch 1 | 12 / 16 / 16 | Running |
| Qwen, per-test diff hunk and test-code retrieval | 12 / 16 / 16 | Inputs being built |

The second Astra pass sees all paths in pass one, then excerpts from its own top 3% plus 16 label-free lexical candidates. It spends the same execution budget. Its development result selects it as the primary zero-shot comparison for fresh cases. The leading small result ties the path-only control at 1%. The code-aware control leads it by four retrospective changes at 1%. At 5%, the history blend catches three more changes.

The history and portable trees each received 12.5% weight after an October-only grid search. History coverage is 58/66. The other eight use Qwen alone. Both trees use far fewer than the approximately 404M parameters remaining above Qwen's measured 595,776,512 base parameters. The listwise model trained on 263 positive lists per epoch across 203 changes with negatives mined from the full training inventories. Epochs 1 through 4 caught 12, 10, 10 and 10 development changes at 1%.

Full-suite fresh replay is running for ten recent failed CI heads from five PRs. Sixty-one additional distinct recent PRs were selected by a subsequent test edit for a separate, targeted-replay cohort. The targeted outcome will measure finding a known failure with the entire inventory as the scoring denominator. Positive labels stay unopened until finalist freeze. Branch aliases without historic PR metadata remain an audit item. Primary and supplemental cohorts must be reported separately.

### Active experiments

- Weak supervision from 1,338 pre-October merged JS changes with 2,559 co-edited tests, followed by replay tuning. Compare the Qwen3 reranker with Qwen2.5-Coder-0.5B-Instruct at a fixed 1,024-token pair budget. Each stage has its own checkpoint.
- Use three branch-disjoint folds to generate out-of-fold Qwen scores on all 203 training changes, then fit a small stacker using those scores and portable lexical features.
- Improve context selection. Test query-conditioned hunks plus test assertions at identical sequence length. Give the same model two views only if October supports it. Record the extra inference time.
- Evaluate the locked finalists on the recent branch-disjoint data. Stronger substantive options still available include using the full dependency graph with an all-file fallback, training across multiple context views, stronger learned retrieval from warm-start history and collecting a larger independent failure cohort.

At 00:49 the same 596M checkpoint reached 14/16 on October when scoring each PR with two context views. Its selected ranks weight test-specific hunks by 0.67 and the standard compact diff by 0.33. Both 5% and 10% caught 16/16. This ties the code-aware Astra control on development data and doubles neural scoring passes. Retrospective scoring has started.

The first mined-negative checkpoint caught 41/57/59 on retrospective changes, versus pointwise Qwen at 42/59/60. Keep the pointwise checkpoint as the primary parent. A deterministic SHA-hash sample of 12 supplemental pre-edit PRs with a plausible Jest target received full-suite replay, independent of any replay outcome. Report these separately from recent CI-failure heads. The draft research PR is [#242](https://github.com/Gradiated/gradiated/pull/242).

At 00:55 a history-only retrieval index had traversed 62,211 first-parent commits before October, yielding 10,225 changes with both a changed source and a changed JS test. Ranking with the development-selected lexical/history tree alone scored 40/54/58 retrospectively. This failed to improve on the smaller fusion. The new history features will also be evaluated with out-of-fold neural scores. The remote copy of the pointwise adapter was verified at 9,189,904 bytes. Its location and SHA-256 are in artifacts.json.

The all-code Astra sensitivity analysis is running on development cases. It reads a code excerpt for every candidate in independent shuffled shards, then reranks their nominations together with the path baseline. Its per-case `seconds` measures serialized model service time. Adopt it for the fresh comparison only if it improves the primary October metric or ties it with better secondary metrics. Keep the previously frozen two-pass comparison available regardless.

At 00:58 the two-view Qwen holdout finished at 40/54/62, compared with Astra at 52/56/61. The two-view October tie failed to transfer. The paired 95% branch-bootstrap interval for its 1% difference from Astra is −30.4 to −6.1 percentage points. The larger-budget result does not offset its primary deficit. The 16-case development set has now selected several alternatives that lost on the larger retrospective cohort. Prioritize cross-fitted estimates across the 203 earlier changes and inspect stability across folds before freezing a finalist.

## 01:10 Berlin — exact-revision dependency tree leads retrospectively

The small tree trained on 203 earlier changes and selected on October caught 56/61/65 out of 66 retrospective changes at 1%/5%/10%. Code-aware Astra caught 52/56/61. At 1%, eight changes were caught only by the tree and four only by Astra. The paired 95% branch-bootstrap difference is +6.1 percentage points with an interval from −5.9 to +16.7. The observed lead needs independent confirmation. The tree uses 100 trees, 1,200 leaves, 1,100 splits, 84 features and 151,741 bytes on disk. It requires no language model at inference.

The graph resolves imports in the historical PR tree, reduces the weight of mocked imports and high-fanout dependencies, and propagates changes through up to six import steps. Two steps reached at least one failing test in 61/66 changes at a mean 19.8% of the inventory. Three steps reached 65/66 changes. Under fixed tree settings, lexical features alone caught 40/54/60; adding two graph steps produced 55/61/65. A graph-only tree caught 52/63/63. The exact all-feature model was frozen in dependency_tree_lock.json before reading fresh outcomes. A separate scorer reproduced the 56/61/65 counts.

On 12 chronologically spaced changes with local Git objects and prepared compact texts, CPU ranking took 11.5 seconds for the first PR with an empty import parser cache. Subsequent PRs took 3.40 seconds at the median and 4.14 seconds at p95. This includes rebuilding the graph at the revision and sorting every candidate. It excludes Git network fetch and preparing compact texts.

Fresh branch auditing covered 113 distinct PRs against 304 historical heads and 292 branch names. The older 53-state CI reserve comprises 47 independently held-out PRs first replayed tonight; its dates follow training and overlap the older evaluation period. Report it separately from the truly recent failed-CI heads and pre-edit audits. An audit of 418 recent PR commits across check suites found one additional qualifying CI failure. Fresh prediction version 2 excludes deleted sources exactly as the historical builder did. The canonical collector reuses Astra results only after verifying identical model inputs.

The compact/rich Qwen stacks, budget interleaving, balanced branch bagging, and cached runtime coverage are additional experiments. Model-mined negatives and weakly supervised code-model tuning have not beaten the static dependency tree in development. Fresh outcome files remain sealed.

## 01:39 Berlin — how much did training add?

Each cell gives the number of failing changes caught at 1%, 5%, and 10% of all enumerated frontend Jest files. The retrospective set contains 88 failing files across 66 changes and 63 branches. All 203 training, 16 October, and 66 retrospective changes used full-suite replays. The initial CI failure was a condition for inclusion.

| Method | October, 16 changes | Retrospective, 66 changes |
| --- | --- | --- |
| Untuned shortest import distance | 10 / 11 / 12 | 38 / 51 / 58 |
| Untuned symbol-weighted import diffusion | 16 / 16 / 16 | 56 / 64 / 65 |
| One trained dependency tree | 15 / 16 / 16 | 56 / 61 / 65 |
| Branch-bagged dependency trees | 16 / 16 / 16 | 57 / 63 / 64 |
| Zero-shot Astra with two-pass test code | 14 / 16 / 16 | 52 / 56 / 61 |
| Same Astra ranks plus untuned import diffusion | 16 / 16 / 16 | **58 / 64 / 65** |
| Zero-shot Astra with code from every file | 15 / 16 / 16 | Running |
| Qwen reranker after co-edit pretraining and replay tuning | 13 / 16 / 16 | 40 / 59 / 60 |
| Qwen2.5-Coder after co-edit pretraining and replay tuning | 11 / 13 / 13 | 32 / 48 / 53 |
| Qwen reranker fine-tuned with import traces in test text | 12 / 16 / 16 | 39 / 57 / 61 |
| Two-view Qwen and out-of-fold history stack | 15 / 16 / 16 | 41 / 58 / 62 |

The 32-tree-model ensemble used training branches held out from each member to choose its mix. At 1%, nine retrospective changes were caught only by the ensemble and four only by two-pass Astra. The difference of +7.6 percentage points has a 95% branch-bootstrap interval of −3.0 to +17.9. The untrained structural rule tied the single tree and trailed the ensemble by one change. Giving two-pass Astra the same untrained signal raised it to 58, one ahead of the ensemble. The retrospective comparison supports the value of the import information. The gain attributable to fitting the small model is uncertain. Both graph-aware controls can use the same local static analysis.

The all-code Astra service temporarily returned 503 with a retry interval. Completed shards are cached. Its retry wrapper shares the server-provided cooldown and a four-request cap. The frozen prompts and selection algorithm are identical. Timing from a retried run includes waiting. An additional Astra prompt that explicitly reads dependency chains is also under measurement. The early neural comparisons and import-graph numbers above use complete matched retrospective cohorts.


## 01:49 Berlin — a small language model ties the graph-informed Astra control at 1%

A Qwen3-Reranker-0.6B trained to choose one test from four improved the branch-held-out training result from 152 to 155 of 203 changes when given 25% of the weight inside the graph ensemble's top 4%. The 494M coder selected the same blend and reached 154. Both caught all 16 October changes. On the 66 retrospective changes, the 596M model plus the graph ensemble caught **58 / 63 / 64**, against **58 / 64 / 65** for graph-informed zero-shot Astra. At 1%, they found 68 and 70 of the 88 failing files, respectively. Matching the count of caught changes does not establish equivalence. The coder blend returned 57 / 63 / 64. Candidate selection and checkpoint weights use earlier replay labels. The 25% blend was fixed using branch-held-out predictions before the retrospective comparison.

For the Qwen slate, a fresh inference implementation reproduced the counts. Scoring the shortlisted groups and combining them with cached graph-ensemble predictions took a median 2.42 seconds per retrospective change, with p95 3.09 seconds. The measurement combines recorded neural and tree scoring time and excludes building the dependency graph and preparing text. The 32-member structural ensemble occupies 4,898,930 bytes. The Qwen LoRA adapter is 18,380,008 bytes and merges into the 595,776,512-parameter base.

Parsing exported definitions, private helper references, re-exports, and changed package manifests improved the branch-held-out tree ensemble from 152 to 155 changes at 1%. Its retrospective counts were 56 / 65 / 65. It improved the 5% result and missed one more change at the primary budget. A separate complete-list neural ranker and historical runtime coverage are under evaluation.


## 02:00 Berlin — current comparison

The CPU-only mixture caught 59 of 66 changes and 71 of 88 failing files at 1%. Its version containing the four-choice Qwen caught 59 changes and 70 files. Graph-informed Astra caught 58 changes and 70 files. The CPU mixture trailed at 5% (62 versus 64) and tied at 10% (65 each). The paired interval for the primary difference includes a tie. Neither one extra change nor the equally good CPU result supports attributing a clear win to neural fine-tuning.

The CPU mixture combines import diffusion, lexical and structural tree scores, syntax-aware propagation, lagged test profiles and a small neural network over numeric features. The latter was trained against the 1% ranking boundary and contains no language model. Adding raw test profiles increased branch-held-out catch to 165/203 but yielded 56/66 retrospectively and only 61/66 at 10%. We therefore keep tracking performance as history ages. Rolling-origin training on July, August and September selected a softmax tree objective without time decay, yielding 58/61/63 retrospectively. Its training excluded unconfirmed files from the loss. All these October comparisons caught 16/16.

The fresh sample now includes 32 hash-sampled PRs from 107 eligible recently merged frontend PRs. Thirteen sampled PRs also occur in another fresh cohort. The samples will be reported separately. An assertion-level recheck of all 88 original reference files is running, alongside original-outcome-blind fresh predictions. Complete-file dense retrieval has packed 13,143 distinct path-and-blob versions across the earlier and retrospective changes.

## 02:24 Berlin — full-file retrieval and historical execution coverage

Each count below uses every eligible Jest file at the historical head. A hit means at least one of the known failing files was selected on that change.

| Selector | Held-out branches in training, 1% (203) | October, 1% (16) | Retrospective changes, 1% / 5% / 10% (66) | Retrospective files, 1% / 5% / 10% (88) |
| --- | ---: | ---: | --- | --- |
| 137M CodeRankEmbed, frozen, full-file windows | 127 | 12 | 46 / 58 / 63 | 53 / 68 / 77 |
| 137M CodeRankEmbed, query projection plus graph | 162 | 16 | 56 / 64 / 66 | 66 / 79 / 81 |
| 596M Qwen3-Embedding, frozen, full-file windows | 75 | 8 | 23 / 41 / 51 | 25 / 48 / 62 |
| 596M Qwen3-Embedding, query projection plus graph | 156 | 16 | 57 / 63 / 64 | 66 / 77 / 79 |
| 137M CodeRankEmbed, replay query LoRA plus graph | 163 | 16 | 58 / 66 / 66 | 68 / 80 / 81 |
| Trees with historical runtime modules and functions | 159 | 16 | 58 / 63 / 65 | 69 / 77 / 80 |
| CPU rank mixture | 162 | 16 | 59 / 62 / 65 | 71 / 76 / 80 |
| Zero-shot Astra with explicit import traces | — | 16 | 57 / 64 / 65 | 69 / 78 / 79 |
| Zero-shot Astra with untuned graph fusion | — | 16 | 58 / 64 / 65 | 70 / 78 / 79 |

The complete-file bi-encoders indexed 13,143 distinct path-and-blob versions across the original 285 changes. The path, compact query and eligible source diff windows were scored against the test windows. On the retrospective set this covered 233,877 file/change pairs. The learned 137M query adapter has 442,368 trainable parameters. Its test-file vectors are reusable across identical revisions. At the 5% budget its graph blend caught a failure on every retrospective change, covering 80 of 88 failing files. See the [CodeRankEmbed projection results](dense_nomic_metrics.json), [Qwen results](dense_qwen_metrics.json), [adapter evaluation](query_tuning_replay-only.json), and [Astra comparison](explicit_astra_retrospective.json).

Seven mainline Jest runs with V8 coverage yielded 13,997 recorded suite instances. Each change used only a snapshot proven to be an ancestor of its merge base. The May snapshot returned 476 of 724 test files and each later snapshot returned its full inventory. See the [capture counts and checksums](coverage_capture.json) and [coverage tree results](coverage_bag_metrics.json).

A stricter replay reproduced all 88 historical failing test files across all 66 changes. Every file failed an assertion twice on the PR head and passed at its merge base. All 88 produced a conclusive initial test status. The stricter label definition yields the same historical counts. [Strict replay comparison](strict_replay_metrics.json)

Giving untuned Astra access to the prior passing-suite coverage raised its retrospective catch to 59 / 64 / 65 changes. Its 1% result now ties the CPU mixture. A separate query adapter initialized on 688 older PostHog co-edit PRs and then fitted to replay failures reached 59 / 65 / 66 with the graph. [Coverage-aware Astra](coverage_astra_metrics.json) and [weakly initialized code encoder](query_tuning_initialized.json)

The trained 149.6M GTE cross-encoder also scanned complete test files. At a 1% / 5% / 10% file budget it caught 33 / 47 / 52 retrospective changes, compared with 32 / 47 / 51 when it received compact excerpts. Its October-selected standalone aggregation averaged the three best windows. The 66 changes required 1,469,006 diff-excerpt/test-window comparisons and 929 million input tokens. Median scoring time was 33.4 seconds per change. The graph-only blend won the October selection for this model. [Window scores and timings](gte_window_metrics.json)

## 03:00 Berlin — different selectors win under different conditions

The 137M code encoder initialized on 688 historical co-edit PRs and then tuned on 203 replay changes complements the CPU coverage model. An interleaving policy selected on earlier branches assigns about 37.5% of the first budget to the encoder and 62.5% to the CPU model. On the retrospective panel it catches 61 / 64 / 66 changes and 72 / 78 / 81 failing files. At 1%, the coverage-aware Astra control catches 59 of 66 changes and 71 of 88 files. The paired 95% branch-bootstrap interval for the candidate’s lead is −3.0 to +9.0 percentage points. A replay-only encoder portfolio reaches 59 / 66 / 66 changes. Both portfolios catch all 16 October changes at all budgets. These 66 changes informed subsequent research choices. [Initialized portfolio](portfolio_weak_metrics.json), [replay-only portfolio](portfolio_replay_metrics.json), [paired comparison](portfolio_vs_coverage_astra.json)

The file budget measures a different quantity from execution cost. On the two applicable ancestor snapshots, uninstrumented Jest durations were measured twice in different test orders. Timings cover 200,288 of 233,877 candidate file/change pairs and 1,927 of the initialized portfolio’s 2,304 selected pairs at 1%. Among the measured pairs, that selection consumes 3.47% of summed test-worker milliseconds, against 2.78% for coverage-aware Astra. The 5% and 10% initialized selections consume 16.93% and 29.03%. Job startup, parallel scheduling and unmeasured files are outside this calculation. [Measured suite costs](retrospective_suite_costs.json)

Line-level historical coverage produced 58 / 63 / 63 with the learned ensemble and 59 / 64 / 65 when supplied to Astra with module coverage and the import graph. The coarser module ensemble reached 58 / 63 / 65. [Line-level captures](line_coverage_capture.json), [learned scores](line_coverage_bag.json), [untuned control](line_coverage_reference.json)

The causal-code filename model scores every possible test path as a token continuation of the PR diff. The untuned 494M checkpoint found 25 / 30 / 39 changes and the replay-only fine-tune found 22 / 38 / 41. The 1% operating point favored the retrieval encoder. [Filename generation](path_generation_results.json)

A forward reconstruction fits every learned weight in the two encoder-plus-graph variants on the 123 June–August changes, drawn from 119 branches with zero overlap against September or October. Across 80 September changes, the replay-only query adapter plus graph caught 59 / 72 / 75. The co-edit-initialized adapter plus graph caught 55 / 69 / 73. Both caught 15 / 16 / 16 on October. This reversal at 1% is evidence of sensitivity to the training period. The fitted six-channel mixtures and portfolios are a separate forward comparison. [Split audit](september_split.json), [forward results](september_forward_results.json)

## 03:20 Berlin — forward validation and an equal-time comparison

The complete pre-September reconstruction selected the replay-only portfolio on the larger forward panel. It caught 61 / 73 / 75 out of 80 September changes, against 58 / 72 / 75 for the co-edit-initialized portfolio and 60 / 70 / 75 for the CPU mixture. Both portfolios caught 16 / 16 October changes at all budgets. Every component, including the historical profiles, mixture weights, numeric network and allocator, was fitted or filtered using the pre-September horizon. The relative performance of the two training recipes reverses between September and the later retrospective panel. [Forward results](september_forward_results.json)

On a **worker-time budget**, the counts are lower. Two uninstrumented passing timings from an earlier ancestor were available for 69 of 88 known failing files. That leaves 51 eligible retrospective changes, with 15 excluded because no known failing file had an observed duration. File order was truncated or amended to fit 1%, 5% or 10% of the sum of all timed suite durations for that PR. A cheap-file penalty was selected on earlier data, with the CPU penalty also applied to Astra.

| Selector | 1% worker time (51) | 5% | 10% |
| --- | ---: | ---: | ---: |
| Coverage-aware Astra | 35 | 45 | 49 |
| CPU coverage mixture | 34 | 45 | 48 |
| Co-edit-initialized code encoder with graph | 35 | 46 | 49 |
| Co-edit-initialized portfolio | 33 | 46 | 49 |
| Replay-only portfolio | 34 | 45 | 50 |

The observed 1% file-count lead for the co-edit-initialized portfolio does not transfer to this measured-duration subset. [Worker-budget comparison](worker_time_budget.json)

Learning propagation along six import hops gave 55 / 65 / 65 alone and 59 / 65 / 65 when combined with the earlier graph ensemble. A separate allocator that rewarded coverage of different changed source files selected a zero reward in both training horizons. The first 80 mutation experiments produced 51 confirmed detections and 237 measured non-detections in 352 attempted mutation/test pairs. The resulting estimator distinguished detections among held-out source modules (ROC AUC 0.933 on the observed covered edges). Transferring its scores to real changes yielded 57 / 63 / 65. [Learned graph](graph_network_results.json), [diversification](diversification_results.json), [mutation transfer](mutation_may_results.json)

The fresh identity audit now covers the historical profile corpus as well as supervised PRs and co-edit training. Two October repair-parent PRs share a branch with the profile lookup data. Exclude them from the portfolio confirmation. The original tree has a separately recorded audit against its own supervised training and evaluation inputs. The later repair-parent panel remains independently sealed until 06:45 Berlin.

## 03:30 Berlin — shared encoders and interpolation

Jointly fitting the test-file and query representations improved standalone retrieval to 47 / 59 / 64 retrospective changes. Its replay-trained blend with the earlier graph ensemble caught 60 / 65 / 66, including 71 of 88 failing files in the first 1%. A portfolio that adds the CPU model to those ranks reached 60 / 66 / 66. Scoring uses one shared adapter on the 137M base. Complete test documents are re-indexed under the fitted model.

Combining the two query-only adapters at inference reached 60 / 66 / 66 in a single portfolio and 58 / 73 / 75 in the September reconstruction. Interpolating their actual low-rank weight updates instead selected 25% co-edit initialization at the full training horizon, yielding 59 / 66 / 66. The earlier horizon selected a 50% interpolation and yielded 56 / 69 / 75 with the graph on September. The original replay-only portfolio retains the stronger forward primary result. [Shared-encoder comparisons](shared_encoder_results.json)

## 03:52 Berlin — historical CI and the run-budget curve

At each of the 66 retrospective heads, the historical PostHog script and the revision's own Jest resolver selected all 88 confirmed failing files under the ready-PR policy with the frontend gate active. They selected 102,229 of 233,877 file/change pairs (43.71% pooled). The per-change median was 24.97%. Fifty-six changes used related-test selection and ten triggered a full run. Forcing the learned portfolios or coverage-aware Astra to prioritize native CI's set changed none of their 1%, 5% or 10% catches on these heads. [Native policy replay](native_policy_results.json)

On the 66 retrospective changes the replay-trained portfolio caught 40 at 0.25% of files, 54 at 0.5%, 59 at 1%, 62 at 2%, and all 66 at 5%. Counting every individual failing file gives 80 of 88 at 5%. On independent September validation, a 3% budget chosen for 95% recall in pre-September branch-held-out training caught 70 of 80 (87.5%). The same threshold caught 16 of 16 on the smaller October development sample. [File-budget curve](file_budget_curve.png), [full thresholds and denominators](file_budget_curve.json)

With strict pre-September training, the joint query/document portfolios reached 57 / 73 / 75 (replay-only) and 60 / 72 / 74 (co-edit-initialized) at 1%, 5% and 10% of all files. A token-level late-interaction portfolio reached 56 / 71 / 74. A second-stage tree using complete expert ranks improved the earlier cross-fitted 1% count to 165 of 203, then caught 56 of 80 September changes, five fewer than the original replay-trained portfolio. [Shared-encoder and ranker measurements](shared_encoder_results.json)

## 04:27 Berlin · Training on difficult changes and timing the selected tests

Training a new 137M adapter on graph-selected negatives and upweighting cases where the graph missed produced 61 / 72 / 76 catches on 80 forward September changes. The original replay-trained portfolio caught 61 / 73 / 75. Both caught all 16 October changes at each budget. The focused variant caught one more earlier branch-held-out change at 1% (164 vs. 163 of 203), which gives it the lead under the registered tie-break. Its original retrospective score was 58 / 65 / 66. Doubling the weak-initialization corpus to 1,308 source/test co-edits yielded 60 / 72 / 74 on September. Distilling the structural ranking into the encoder yielded 60 / 74 / 76 for the portfolio. [Training comparisons](structural_training_results.json)

On the original 66 changes, PostHog's historical ready-PR rule selected files accounting for **60.86% of measured worker time**, with a per-change median of 54.72%. The focused portfolio's top 1% of all files accounted for 3.42% of measured worker time. The replay-only portfolio used 3.11%, and two-pass coverage-aware Astra used 2.78%. The pooled comparison includes 200,288 timed file/change pairs out of 233,877. On the 51 changes with a timed failing file, the focused portfolio caught 34 / 46 / 48 using the 1% / 5% / 10% worker-time caps, against Astra's 35 / 45 / 49. These costs sum Jest file durations on a prior ancestor. GitHub billing and CI wall-clock savings have not been measured. [Native and model timings](native_worker_costs.json), [equal-time results](worker_time_budget.json)

A learned allocator used agreement between the CPU and encoder to move slots across PRs within an exact batch budget. On September it caught the same 61 of 80 at 1%, selecting 1,634 files across the batch. Individual PR budgets ranged from 0.53% to 1.61%. At 5%, catches fell from 72 to 71. On the November–December retrospective cohort, adaptive allocation gained one change at both budgets. The forward test did not support changing the per-PR policy. [Batch-budget results](structural_training_results.json)

After indexing, the focused encoder scored an entire historical Jest inventory in a median of 84 ms on one B300 with resident test vectors and a tokenized query. For the co-edit-initialized command-line selector, ten distinct historical changes reproduced every ordered top-1% list. The first call took 203 seconds with a cold cache. The next nine distinct changes took a median of 122 seconds with the parser and document caches reused. These end-to-end times include the structural features and reflect concurrent campaign load. [Component timings](inference_costs.json), [cross-PR command-line measurements](cli_cross_pr_latency.json)

## 04:47 Berlin · What the failed CI shard tells us

Historical job status identified a confirmed failure's shard in 59 of 60 eligible pre-September training changes (68 of 70 individual failing files). Uniformly placed failures would have matched in an expected 24.5 changes. We required a known full EE matrix with at least one failing and one other possible shard, a matched run ID and commit, and a known historical Jest sharding rule. Thirty-nine other training changes had ambiguous selective runs or no failed EE job. [Shard alignment and exclusions](shard_supervision_alignment.json)

Training with 60 extra, branch-disjoint coarse labels used each candidate's probability mass in the observed failed shard. Both the learned blend and its identical architecture trained only on exact labels caught 62 of 80 September failures at 1%. The plain focused portfolio caught 61. The full training horizon selected zero weight for this additional ranker. A wider April–May search found 577 runs with both a confirmed failed EE shard and a successful EE shard among 4,125 failed frontend workflows. We registered 128 independent PRs for reconstruction. [Shard training results](shard_training_results.json)

On September, the focused portfolio caught 54 of 60 changes with a direct import from a failing test to a changed file, 7 of 15 with only a transitive import, and 0 of 5 with no import path within six hops. On November–December the corresponding counts were 42 of 42, 16 of 23, and 0 of 1. These groups are defined using the actual failing file after the fact. A model that used agreement between ranking experts to route each PR did not improve forward change catches. [Observed failure slices](failure_slices.json), [routing comparisons](shard_training_results.json)

Reverting the production edits in 50 earlier fixed PRs supplied 60 observed failing test pairs and 245 observed passing pairs. Initializing a 137M encoder on these examples and then fine-tuning on the original CI replay task yielded 60 / 73 / 75 of 80 September changes, versus 61 / 73 / 75 with direct replay training. An independent expansion replayed 111 additional old CI heads in time for training. Five passed its strict admission rules. The refitted structural bag caught 58 / 62 / 65 on the original retrospective changes. [Training comparisons](structural_training_results.json)

The first directly shard-pretrained query adapter indexed all 71,470 PR/file pairs across the 60 additional changes. After failure-focused fine-tuning, its portfolio caught 61 / 73 / 75 on September and 59 / 65 / 66 on November–December. On the earlier branch-held-out tie-break it caught 163 of 203 at 1%, compared with 164 for failure-focused training without the shard initialization. Four passing-coverage snapshots also supported 320 mutation experiments, producing 189 confirmed detections and 1,574 measured non-detections in 1,830 attempted test pairs. The resulting standalone structural ensemble caught 58 / 63 / 65 on the retrospective cohort. [Encoder results](structural_training_results.json), [mutation transfer](mutation_transfer_complete.json)

## 05:00 Berlin · First prospective release

The lock chose the failure-focused portfolio using the registered forward and branch-held-out tie-breaks. Before any new outcomes were opened, the archive committed its rankings for 232 heads, the all-code Astra-plus-coverage rankings for 69, and the two-pass coverage controls for 219. The evaluator preserves these timestamps, distinguishes later completions, and checks prior prediction hashes. The nine eligible heads in the most recent CI sample represented four PRs. Nine older CI-reserve heads represented nine more PRs. In 32 separately selected random recent PRs, no unchanged test satisfied the repeat-fail-at-head, pass-at-base definition. They provide no failure-recall denominator. Some unrelated suites had inconclusive execution statuses on each eligible head; each counted failure had conclusive repeated observations. [Signed-by-hash cohort and model lock](finalist_lock.json), [initial results](initial_blind_results.json)

The two-pass coverage-aware comparison is complete for the 18 CI changes and four repair parents. Eight of the 18 CI heads and all four repair-parent heads still needed the stronger all-file baseline at release. The later repair-parent panel and November inverse-fix outcomes remain sealed until 06:45 Berlin.

## 05:13 Berlin · Execution profiles and archival supervision

A second selector gives equal reciprocal-rank weight to the frozen finalist and a rule based on the import graph and previously observed test execution. At 1% it caught 65 of 80 September changes, up from 61, and 19 of the 22 changes in the first release, up from 18. Both samples informed the rule choice. On earlier branch-held-out changes it fell from 164 to 154 of 203, and on the original retrospective changes both caught 58 of 66. At 5% and 10% the September result also fell, from 72/76 to 71/73. The 43 configurations included sparse and neural matching of 10,374 historical execution documents. The chosen rule used the exact structural ranks. The rule and rankings already available for 40 of the 105 registered follow-on PRs were frozen at 05:12 Berlin. [Development comparison](trace_retrieval_results.json), [secondary lock](challenger_lock.json)

The April–May archive yielded 98 exact historical Jest inventories. Adding these to the earlier 60 weakly labeled branches produced 158 independent training changes with failed-shard signals. The 137M encoder initialized on all 158 then tuned on file-level replay labels caught 58/72/75 of 80 forward September changes at 1%/5%/10%. The same focused architecture trained directly on the file labels caught 61/72/76. Both caught 58/65/66 on the original retrospective set. [Matched training results](shard_training_results.json)

## 05:30 Berlin · Where selection helps and where it fails

Untuned import diffusion caught 17 of the 18 freshly replayed CI changes at 1%, matching the frozen trained model's change count. Uniform selection at the same per-change budgets would catch an expected 0.18 of 18. Across the 17 changes with available native ready-PR selections, PostHog's historical policy caught all 17 and selected 33,155 of 60,889 possible test-file runs. The frozen model caught 16 of those 17 at 1%. [Fresh baselines and matched denominators](initial_attribution.json)

The frozen selector missed a broad dependency update that broke the emoji picker test. Two-pass code-only Astra ranked that test first. The small model ranked it below 10%. A diagnostic rule tracing changed dependency versions through npm packages and local imports moved it to rank 25. This change used the already opened result. The determined rule did not recover either earlier dependency-only failure at 1%, and lost one retrospective 10% catch. A separately registered sample of package-changing PRs will check whether it transfers. The full ranker fitted on the 18 earlier manifest changes selected zero additional weight. [Package investigation](package_development.json), [independent sample](package_frame.json)

Training the 137M code query encoder with contemporary commit subjects yielded 61/73/76 on September and 59/64/66 retrospectively at 1%/5%/10%. A same-length path-word control scored 58/74/76 and 59/65/66. The original focused query scored 61/72/76 and 58/65/66. [Intent and placebo results](intent_context_results.json)

## 05:48 Berlin · Fine-tuning two other all-file retrievers

Fine-tuning Qwen3-Embedding-0.6B improved its standalone September result from 32/53/59 to 42/58/64 of 80 at 1%/5%/10%. With the CPU and graph signals, its portfolio caught 60/72/74. CodeT5+110M caught 36/55/58 after tuning, compared with 37/55/63 from its stock weights. Its portfolio caught 60/72/76. The 137M focused portfolio caught 61/72/76 on those same changes. All three query adapters trained against hard, structurally similar negatives and scored every file in each revision's Jest inventory. [Encoder parameters, training decisions and matched measurements](alternate_encoder_results.json)

On the complete initial set of 18 prospective CI failures, the all-file, coverage-aware Astra control caught 18/18 and the frozen model caught 17/18 at each of the three file budgets. One PR supplied the sole discordant head. The PR-clustered 95% bootstrap interval for the percentage-point difference at 1% was −20 to 0; the paired randomization test gave p=1.0. [Per-stratum counts and paired results](initial_matched_ci.json)

Combining all three encoders uses 844,198,528 neural parameters including their adapters. The earlier fit chose median semantic rank support at 25% weight on the September horizon. It caught the same 61 changes at 1%, one additional change at 5%, and one additional failing file at 1%. It also left the retrospective 1% change count at 58. This missed the prespecified threshold for submission to the fresh comparison. [Cross-encoder agreement results](encoder_agreement_results.json)

## 05:56 Berlin · What the text contributes

On 80 forward September changes the 137M retriever by itself caught 51 failures at 1% with the full eligible source diff and full test text. Keeping the diff but reducing each test to its path gave 34. Keeping test contents but reducing the PR to its changed paths gave 38. Paths on both sides gave 31. Once the original structural and CPU ranks were restored, the corresponding counts were 61, 59, 61 and 60. The full/full control exactly reproduced the saved neural scores on all 146 September and retrospective changes. [Inference ablation and window counts](inference_text_results.json)

On four preregistered retrospective heads, the co-edit-initialized portfolio and the native selections both reproduced all six known failures. Actual Jest execution with four workers took 56–93 seconds for 31–39 model-selected files. Native selected 3, 754, 2,689 and 2,298 files and took 13, 482, 709 and 782 seconds. The selector adds a separately measured 120–339 seconds on these heads, including structural feature construction. These four heads span the native-selection fractions among ten CLI benchmarks. The runs used one research VM. [Paired suite executions and selection times](paired_jest_wall_time.json)

Across the 32 random PRs, checking PostHog's native selection first would have avoided ten learned-selector calls and reduced the 1% budget from 1,270 to 904 test-file executions. Each of those ten native lists fit inside the original allowance. None of the 32 changes produced a confirmed unchanged failing file, so this sample measures the operational frequency only. On the original 66 failing changes, using the same shortcut would have skipped eight model calls and reduced 2,304 executions to 2,141 while retaining all 58 originally caught changes. [Native shortcut measurements](native_shortcut_results.json)

An additional search by immutable workflow ID screened 400 previously untouched October–December branches with failed frontend workflows. None had a confirmed failed Jest job in the returned metadata: 288 runs had other failures, 53 had empty job lists, and 59 could not be retrieved. No new PRs entered the failure cohort from this search. [Direct workflow screening](late_ci_screening.json)

## 06:12 Berlin · CPU scoring and smaller models

On four logical Xeon 6776P CPUs, the resident FP32 137M retriever took a median of 19.7 seconds per change and 113.5 seconds at p95 across 66 historical changes. This includes reading and tokenizing each PR and comparing against every cached test window. The downstream portfolio caught the same 58/65/66 changes as the B300 version and shared 99.87% of the top-1% slots with it. Dynamic int8 took a median of 13.9 seconds and caught 58/63/65. These measurements used four concurrent replicas per precision, with four disjoint logical CPUs per replica. They exclude structural feature preparation and testing. [CPU latency, model agreement and file recall](cpu_query_results.json)

Limiting the number of encoded PR windows offered another tradeoff. The pre-September training rule chose four windows, reducing the September query count from 4,741 to 319 and the 1% result from 61 to 60 of 80, with 72/76 at the other budgets. The full training horizon chose 32 windows. This cut 4,044 retrospective query windows to 1,512 and changed 58/65/66 catches to 58/64/66. On ten separately timed chronological requests the capped resident FP32 retriever took a median of 19.4 seconds on four logical CPUs. [Budget selection and measurements](query_cap_results.json)

A 3.16M-parameter model trained on 4,688 protected-PR-disjoint source/test co-edits ranked every test path in a median of 1.8 ms on four CPUs after indexing. With failure tuning it caught 23/33/48 September changes, below even cosine overlap of the same hashed path features (40/53/55). Adding its scores to the frozen portfolio gave 61/71/74, versus the original 61/72/76. [Path-model training, controls and timings](path_tower_results.json)

## 06:33 Berlin — label count and including edited tests

A fixed LightGBM model trained on 16 historical branches caught 38–52 of 80 September failures at 1%, depending on which branches it saw. At 64 branches that range narrowed to 55–57, and training on all 119 branches caught 56. On the 66 later changes, the corresponding ranges were 28–52 and 46–54, with 56 caught by the full 195-branch fit. Untuned import diffusion caught 57/80 in September and 56/66 in the later sample. More labels substantially reduced the variability of this tree. Its full fit matched the import rule on the later sample. [Training-size measurements and selected revisions](tree_learning_curve.json)

In the 18 fresh CI failures, the model's 630 selected paths already included 61 of the 64 edited test files. Forcing all edited tests inside the same 1% allowance still caught 17/18. Giving edited tests a separate allowance increased the count to 694 file executions and still caught 17/18. For the four initial repair parents, the larger allowance increased runs from 109 to 139 and catches from one to two. The headline percentages throughout use the original single allowance.

## 06:42 Berlin — additional historical supervision and hunk selection

We reconstructed file-level labels from 98 earlier PRs. Rebuilding the historical HogVM and Quill packages converted hundreds of setup failures into usable observations. Of 2,651 observed file/PR pairs across 97 valid changes, 28 files on 26 PRs failed twice at the head and passed at the merge base. Another 2,577 files passed at the head. Only the 684 observed passes on the 26 positive PRs served as negatives in the final auxiliary encoder training. Initializing from these cases produced 57/72/75 catches in September, compared with 61/72/76 for the original finalist. Mixing the preceding 22-positive-PR archive into every training epoch reached 61/74/75 with one copy and 61/73/74 with three. None improved the primary 1% forward score. [Observed labels and model comparisons](archived_training_results.json)

On September's 80 changes, choosing a training hunk using its similarity to confirmed failing tests improved the standalone encoder from 51 to 54 catches at 1%. Its ensemble caught 57 versus 61 for the original finalist. Choosing a hunk by similarity to hard negatives yielded 51 for the encoder and 58 for the ensemble. Both new ensembles reached 59/66/66 on the retrospective sample. The September advancement rule kept the frozen model in place. [Passage-training measurements](training_passage_results.json)

## 06:45 Berlin — second independent opening

The 96 broad repair-parent PRs had 88 completed replays at opening. One had a confirmed failure. Both the frozen model and coverage-aware two-pass Astra missed that change at all three budgets. Among nine independently selected frontend-specific repair PRs, two had failures in three unchanged test files; both methods caught both PRs and all three files at 1%. Full-suite and targeted replays identified the same two PRs. The all-file Astra reference had finished for one of the three eligible independent changes before opening. The preopening checkpoint included all three model and two-pass predictions. [Opening measurements](followon_first_opening.json)

In the separate synthetic inverse-fix experiment, 35 of 39 changes produced at least one failing file. The primary model caught all 35 at 1%, as did the untuned structural control. All 41 confirmed failing files were tests that the historical repair had edited and that the inverse experiment explicitly replayed. That construction makes this sample substantially easier than the natural repair-parent PRs.

An independent full-suite repeat on four hash-selected PRs from the initial CI sample reproduced all original positive files. The 12 suites previously marked inconclusive across these four PRs all had Jest's suite status `focused`; individual assertions totaled 1,269 passed and 12 pending. Each suite included one pending assertion. Results for the other PRs are unknown. [Per-suite status audit](initial_assertion_status_audit.json)

## 06:53 Berlin — running the actual finalist

The frozen 137M selector's command-line output matched the offline top 1% in exact order on all ten prespecified historical PRs. Starting from an empty parser and document cache took 177 seconds on one B300. The next nine distinct revisions took a median of 79 seconds and p95 of 87 seconds, including feature construction, indexing new file versions and scoring every candidate. Each command used an existing Git checkout and a supplied historical Jest inventory. Concurrent research load differed from the earlier timing of the co-edit-initialized selector. [Per-PR timings and ranked-path checks](focused_cli_latency.json)

## 07:01 Berlin — complete all-file Astra comparison and repeated controls

On all 66 November–December changes, the frozen failure-focused selector caught 58/65/66 at 1%/5%/10%. All-file, coverage-aware zero-shot Astra caught 58/64/66. At 1%, each caught three changes the other missed. The co-edit-initialized selector caught 61/64/66, and two-pass coverage-aware Astra caught 59/64/65. Without graph or coverage fusion, Astra using excerpts of every candidate caught 55/60/62. [Identical-inventory comparison and paired intervals](retrospective_sharded_comparison.json)

All 25 eligible natural heads at the follow-on opening received three additional runs at each revision on separate checkouts. On 24 heads, 30 of the original 31 confirmed files had at least one identical assertion fail on every head run while passing on every base run. The FunnelBarHorizontalChart suite on the remaining PR failed, passed, then failed at the head and passed all three base runs. We retain it in the prespecified primary endpoint. The stricter audit leaves the broad repair-parent cohort with no confirmed failures at that snapshot. [Revisions, assertion identities and sensitivity comparison](alternating_revision_results.json)

On a single resident four-CPU process, the full-precision 137M query and all-file vector comparison took 17.4 s median and 105.9 s p95 over 66 changes. INT8 took 11.6 s median and 71.1 s p95. The fully reconstructed portfolio caught 58/65/66 in FP32 and 58/63/65 in INT8. Timings include diff tokenization and score computation with cached test vectors, and exclude structural preparation, model loading and Jest execution. [Sequential CPU benchmark](cpu_query_sequential_results.json)

Training the small retriever on soft rankings from stock Qwen3-Reranker-0.6B caught 60/72/76 in September versus 60/73/76 when the stock 137M encoder ranked the same training slates. Both reached 59/64/66 retrospectively and missed the advancement threshold. Each student used ground-truth training failures alongside a 30% distillation term. The teacher only scored earlier training PRs. [Teacher, student and comparison results](semantic_distillation_results.json)

## 07:28 Berlin — edited-line challenger, package replay and end-to-end execution

Training the 137M retriever on added and removed lines improved strict September change catch from 61/72/76 to **62/72/75** at 1%/5%/10%. Grouping removed and added lines into separate blocks fell to 55/72/75. The edited-line portfolio caught 61/66/66 retrospectively, compared with Astra's 58/64/66. At 1%, five changes were caught only by the challenger and two only by Astra. The branch-bootstrap interval for the difference spans −3.1 to +12.3 percentage points. On previously opened natural outcomes the edited-line variant matched the original model exactly in change counts, including 17/18 CI heads and 1/4 October repair parents at 1%. Its CLI reproduced the offline ordered first 10% on two historical PRs. [Paired results and CLI verification](diff_challenger_results.json), [model lock](diff_edits_lock.json)

An ablation held the portfolio allocation, test vectors and structural inputs fixed. In September, removing diff context increased the 1% catch from 60 to 62 even with **stock encoder weights**. The previously trained focused encoder moved from 61 to 62 with that same inference-only change. In November–December, both stock and focused moved from 58 to 60, and the edited-line adapter moved from 59 to 61. The input change reduced query windows from 4,044 to 3,602 on those 66 changes. With the edited-line adapter alone, omitting context reduced standalone retrieval from 44 catches to 41, even as the combined selector improved. Blending the unified and edited portfolios by their shortlist overlap produced no additional September catches. [Two views crossed with three encoder checkpoints](adapter_view_results.json), [rank fusion](paired_view_fusion_results.json)

Of 12 registered package-update PRs, 11 passed the independent-identity checks and received complete replay. None had a confirmed new assertion failure, so this sample cannot measure how often the package fallback finds one. All 12 rankings for each of the five package-panel methods were on disk before outcomes opened. In the 05:30–06:20 UTC extension, eight additional failed workflow runs produced no independent default-target PR with a verified Jest failure. [Package outcomes](package_confirmation_results.json), [preopening verification](package_opening_verification.json), [morning CI screen](morning_ci_screening.json)

Four actual paired runs on historical revisions check the time saved by the frozen model's selected file paths. Every known selected failure recurred in both arms. With four Jest workers and separately measured selection time added, the three changes with broad native selections took **127 vs 360**, **123 vs 591** and **126 vs 629** seconds (model vs native). On the PR where native CI selected only three suites, the model selected 31 and took **226 vs 24** seconds. These are isolated execution timings under concurrent load. Production scheduling and parallel CI shards were outside the timed interval. [Selected counts, Jest timings and observed failures](focused_jest_wall_time.json)

## 07:36 Berlin — training variation and practical budget sensitivity

Across three prespecified initialization/data-order seeds, the edited-line selector caught 62, 60 and 62 of 80 September changes at 1%. It caught 61, 60 and 60 of 66 on the retrospective sample. All three seeds caught 66/66 retrospectively at both 5% and 10%. The one-change September gain over the original focused model was sensitive to the seed. [Fixed-allocation seed replication](seed_replicate_results.json)

On the 18 held-out positive CI changes, a budget of 0.25% selected 156 files in total and caught 12 changes with the frozen model versus 13 with all-file Astra. At 0.5%, 313 file runs caught 15 versus 13. At the prespecified 1%, 630 file runs caught 17 versus 18. These thresholds share the same 18 changes. [Change counts and actual files at each budget](final_budget_curve.json), [budget curves](final_budget_curve.png)

A fresh Python process on a prepared historical checkout discovered all 3,115 or 3,407 eligible Jest files without a supplied inventory. Both live-discovery CLI outputs reproduced the ordered historical shortlist, selecting 31 and 34 files. The complete invocations took 46.4 and 47.7 seconds using prewarmed document and parser caches on a B300. A separate repeated Jest enumeration took 1.94 and 1.88 seconds. [Live CLI verification](live_inventory_cli_results.json)

Boosting ranks for unedited tests sharing rare quoted literals with added or removed lines dropped the earlier-selected September 1% score from 62 to 55. The retrospective fit tied at 61 and lost one catch at 5%. An additional screen of all 834 remaining branch representatives in the October–December workflow frame verified no eligible new default-target Jest failures. Of these representatives, 112 had empty job lists and 64 had unavailable job metadata. [Literal retrieval](literal_retrieval_results.json), [remaining workflow screen](remaining_ci_screening.json)

## 07:41 Berlin — shared failure across a PR stack

Three independently registered stacked PR heads targeted sibling branches and had one common merge base. They shared 12 changed source paths. An unchanged GitHub integration suite failed twice on every head and passed at base. A separate three-round alternating audit reproduced the same GitHub sign-in assertion on every head and no base. The frozen model ranked the file 811th, 853rd and 972nd among 4,041 files. The edited-line challenger ranked it 1,102nd, 1,199th and 774th. All-file Astra ranked it 345th, 1,098th and 755th. All blind predictions were archived before seeing these labels. Each immutable workflow still identifies its head SHA, though none of the three heads appears in the current PR commit lists. [Stacked replays](stacked_ci_results.json), [rank and assertion audit](stacked_assertion_audit.json), [prediction commitments](stacked_opening_verification.json)

A diagnostic using GitHub's timestamped CI output recovered this test on the two later stack heads. Each had a connected branch with a completed earlier failed Jest job explicitly naming the suite. Prepending the same signal to Astra also recovered the two later heads. The first head had no completed prior signal in the five-run frame. This used the same 40-file budget and no current-run logs. On the separate 18 CI-identified cases, a strict same-PR, seven-day check found earlier verified runs for five and actionable test annotations for four. Prepending those tests changed neither selector's 1% score there. [Stack history](stack_failure_history_results.json), [same-PR comparison](ci_failure_history_results.json)

## 07:47 Berlin — native evidence and model-seed ensemble

Only 2 of 88 month-stratified failed frontend workflow runs had a failing Jest check annotation naming a test file. Sixty-four runs had no failed Jest job, seven returned empty job lists, and the other 15 had failed Jest jobs without test-file annotations. Of the 25 failed Jest jobs in the sample, seven logs were still accessible. Explicit FAIL lines recovered filenames for the same two runs. A failed workflow alone is a poor label for training a file selector. [Annotation sample by month](annotation_observability_results.json), [log recovery](annotation_log_recovery_results.json)

Equal-weight averaging of the three edited-line encoders caught 61/73/75 of 80 forward September changes and 60/66/66 of 66 retrospective changes. It did not clear the 62-change advancement threshold at 1%. [Seed and ensemble measurements](seed_replicate_results.json)

## Reproducible selections and observed outcomes

The final archive contains 305 natural change inventories and 340 replay attempts. It includes ordered test indexes, public revision identities and cross-checks against every eligible row in the primary paired reports. A separate export within the same bundle reconstructs the historical 16- and 66-change panels, including the tuned 596M Qwen and both all-file Astra controls. Triplicate assertion evidence, the synthetic panel and the extra stacked panel are also included. The archive was read back through the object store's SHA-256 checksum and byte-count metadata. [Export verification](final_export_verification.json), [model and archive identities](artifacts.json)

In the synthetic inverse-fix stress test, 35 of 39 changes produced 41 confirmed failing files. The focused selector, untuned structural control and two-pass coverage-aware Astra each caught all 35 changes and all 41 files at 1%. Every observed failure was in a file co-edited in the historical fix. These synthetic results are separate from the natural-change comparisons. [Synthetic panel](inverse_stress_results.json)

The eight-B300 spot host was released after the model weights, ranks and assertion evidence were verified in object storage. The overnight segment was 7.45 host-hours through confirmed removal. At the quoted $65.152 per host-hour, that is approximately $485 of GPU capacity. The estimate excludes earlier days on the already-running VM, gateway calls and storage. [Compute exposure](compute_exposure.json)

## Public CI metadata coverage at the final cutoff

The all-conclusion pass left 2 date intervals with 60,072 publicly reported runs outside its retrieved pages. Separately, GitHub reported 7 runs in processed windows without returning their IDs. The failed-run pass surveyed the full time range, with one reported run whose ID was unavailable. Together with the five earlier archives, the deduplicated metadata contains 284,669 distinct workflow IDs. Exact-head linkage from the new crawl covered 203/203 training, 16/16 October and 59/66 retrospective changes. [Workflow census](workflow_census_results.json), [first cutoff](workflow_census_first_cutoff.json), [archive checksums](artifacts.json)

## Zero-shot Luna and Terra on the original 66 changes

This follow-up compares the previously frozen 137M selector to three pretrained hosted models with no PostHog-specific training. Each hosted model received the same public diff and historical inventory, generated its own nominations, and used the same prompts and high reasoning effort. The panel covers 66 previously examined changes on 63 branches, with 88 known failing files among 233,877 file/change pairs. All counts below use complete paired predictions.

| Model and inputs | Caught at 1% | At 5% | At 10% | Failing files found at 1% (of 88) |
| --- | ---: | ---: | ---: | ---: |
| 137M trained selector | 58 | 65 | 66 | 69 |
| 137M trained encoder alone | 43 | 62 | 62 | 50 |
| Import graph and coverage alone | 44 | 63 | 65 | 54 |
| Luna, paths | 32 | 40 | 45 | 35 |
| Terra, paths | 42 | 52 | 55 | 46 |
| Astra, paths | 48 | 56 | 61 | 58 |
| Luna, paths + structure | 49 | 61 | 65 | 59 |
| Terra, paths + structure | 57 | 63 | 65 | 69 |
| Astra, paths + structure | 59 | 64 | 65 | 71 |
| Luna, all-test excerpts | 38 | 49 | 54 | 45 |
| Terra, all-test excerpts | 56 | 57 | 57 | 67 |
| Astra, all-test excerpts | 55 | 60 | 62 | 68 |
| Luna, all-test excerpts + structure | 52 | 61 | 64 | 64 |
| Terra, all-test excerpts + structure | 59 | 64 | 65 | 70 |
| Astra, all-test excerpts + structure | 58 | 64 | 66 | 70 |

“Structure” adds the same fixed import diffusion and historical passing-test coverage ranks to the hosted models. The 137M selector combines its trained encoder with its previously fitted portfolio.

| Model | Median path-pass responses / tokens | Median all-file responses / tokens | Path-pass elapsed | Path pass + sharded wall time |
| --- | ---: | ---: | ---: | ---: |
| Luna | 1 / 44,108 | 27 / 506,606 | 46.5 s | 226.2 s |
| Terra | 1 / 42,076 | 27 / 467,996 | 25.2 s | 83.9 s |
| Astra | 1 / 44,552 | 27 / 483,176 | 36.8 s | unavailable |

Token counts cover successful responses with reported usage. The path pass supplies all paths, and its output is reused in the all-file pass. The latter reads an excerpt of every test in shuffled shards and reranks the nominations. Timings use prepared inputs and exclude feature construction and structural fusion. Shards overlap. The original Astra archive recorded summed service time. Separately, the 137M complete CLI took a median of 79 s over nine warm revisions with a supplied inventory. The gateway supplied token counts without actual billed dollars.

Luna and the 137M selector disagreed in both directions at 1%. Luna alone caught one change and the small selector alone caught 7. The 95% branch-bootstrap interval for Luna minus the 137M selector spans -16.9 to -1.5 percentage points.

Terra and the 137M selector disagreed in both directions at 1%. Terra alone caught 3 changes and the small selector alone caught 2. The 95% branch-bootstrap interval for Terra minus the 137M selector spans -4.6 to +7.9 percentage points.

[Measured results and paired uncertainty](zero_shot_model_results.json), [per-change top 10% rankings and usage](zero_shot_model_rankings.jsonl.gz), [historical inventories](replay_manifest.json), [137M input ablation](inference_text_results.json), [137M CLI latency](focused_cli_latency.json).

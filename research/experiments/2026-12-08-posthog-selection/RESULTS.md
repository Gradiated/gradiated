# Experiment results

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

# PostHog frontend test selection

Given a public PostHog PR diff, the selector produces a sorted list of frontend Jest files to execute. The research question is whether a model below one billion parameters can match or exceed zero-shot Astra at the same execution budget. See [measured results](RESULTS.md) and the [evaluation contract](CAMPAIGN.md).

The primary metric asks whether the first 1% of all eligible test files contains at least one reproducible failure on a change known to have such a failure. The number of selected files is the integer part of the budget fraction times the commit's full inventory, with a minimum of one. The retrospective cohort consists of 66 failing changes with one to five unedited failing files. It does not estimate failures per typical PR or actual CI wall-clock savings.

## Reproducing the first fine-tune

The compressed manifest contains public PR and merge-base SHAs, changed source paths, failing paths, candidate universes, and the original sampled training paths. Training and evaluation require access to the historical PR commit objects. A checkout of the current default branch alone can lack them. Supply the historical PostHog repository as the first argument.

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

[October controls](october_reference.json), [retrospective controls](retrospective_reference.json), [history fusion](history_fusion.json), [portable lexical trees](portable_tree.json), [hard-negative checkpoint selection](listwise_selection.json), and [two-view development selection](multiview_development.json) give the measured counts. Additional candidates and fresh replays are in progress.

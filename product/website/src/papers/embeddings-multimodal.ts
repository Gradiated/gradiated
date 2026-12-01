import type { PaperGuide } from "./types";

export const embeddingsMultimodalPapers: PaperGuide[] = [
  {
    slug: "matryoshka-colbert",
    shortTitle: "Matryoshka + ColBERT",
    title: "Matryoshka Representation Learning + Multi-Granularity Retrieval",
    authors: "Kusupati et al. / Khattab & Zaharia",
    year: 2022,
    arxivId: "2205.13147",
    arxivUrl: "https://arxiv.org/abs/2205.13147",
    category: "Embeddings, Calibration & Multimodal",
    oneLiner:
      "Train one long-context retriever with nested Matryoshka dimensions (64/128/256/512/768d) for fast coarse ANN recall and full-dimension precision.",
    story:
      "Production retrieval stacks pay massive RAM bills storing full 768d–1024d vectors for millions of passages, or juggle separate coarse and fine encoders. Matryoshka Representation Learning trains a single encoder whose leading 64d or 128d slice does fast vector-DB search while its full vector (or downstream token vectors) handles fine-grained reranking.",
    insight:
      "Sum contrastive InfoNCE loss simultaneously across nested prefix dimensions [64, 128, 256, 512, 768] — independently L2-normalizing each slice — while training with task-specific query_prefix and doc_prefix strings.",
    whyGrad:
      "EmbeddingRecipe now ships built-in nomic-ai/nomic-embed-text-v1.5 (8 GB, 8,192 ctx, native mean pooling) with native matryoshka_dims, query_prefix/doc_prefix, max_seq_len, and MRR checkpoint selection — zero custom PyTorch loop required.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed EmbeddingRecipe with native matryoshka_dims=[64,128,256,512,768], query/doc prefixes, and MRR checkpoint selection.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "embedding",
      model: "nomic-ai/nomic-embed-text-v1.5",
      gpuLabel: "1× L4 / H100 (8 GB)",
      minGpuMemoryGb: 8,
      hfDataset: "sentence-transformers/msmarco-bm25",
      hfConfig: "triplet",
      hfSplit: "train",
      datasetName: "msmarco-bm25-triplets",
      runName: "nomic-matryoshka-retriever",
      maxCostUsd: 5,
      estMinutes: 12,
      estUsd: 0.75,
      cliCommand:
        "grad datasets import hf sentence-transformers/msmarco-bm25 --config triplet --split train --limit 10000 --name msmarco-bm25-triplets && grad train --dataset msmarco-bm25-triplets --name nomic-matryoshka-retriever --recipe embedding --model nomic-ai/nomic-embed-text-v1.5 --pool mean --temp 0.05 --set matryoshka_dims='[64,128,256,512,768]' --max-cost-usd 5 --wait",
      recipeNote:
        "Trains nomic-ai/nomic-embed-text-v1.5 (8,192-token ctx, native mean pooling) with native matryoshka_dims=[64,128,256,512,768], query/doc prefixes, and MRR checkpoint selection.",
    },
    walkthrough: [
      {
        title: "Import MS MARCO hard-negative triplets server-side",
        explanation:
          "Pull sentence-transformers/msmarco-bm25 (config='triplet') directly into a versioned grad dataset with query, positive, and negative text columns.",
        gradCall:
          'client.datasets.from_hf("sentence-transformers/msmarco-bm25", config="triplet", split="train", limit=10000, name="msmarco-bm25-triplets")',
      },
      {
        title: "Configure EmbeddingRecipe with matryoshka_dims and prefixes",
        explanation:
          "Pass nomic-ai/nomic-embed-text-v1.5, matryoshka_dims=[64, 128, 256, 512, 768], and Nomic's search_query:/search_document: prefixes.",
        gradCall:
          'EmbeddingRecipe(model="nomic-ai/nomic-embed-text-v1.5", pool=pooling.Mean(), temp=0.05, matryoshka_dims=[64, 128, 256, 512, 768], query_prefix="search_query: ", doc_prefix="search_document: ")',
      },
      {
        title: "Inspect MRR / Recall@10 and serve truncated vectors",
        explanation:
          "grad automatically picks the checkpoint with the highest held-out MRR and exports encoder_safetensors loadable with SentenceTransformer (or truncated to [:128] and re-normalized).",
        gradCall: 'run.download("./nomic-matryoshka")',
      },
    ],
    gotchas: [
      "Always L2-normalize each truncated Matryoshka slice (vec[:128] / norm(vec[:128])) independently at query time.",
      "Need ColBERT late-interaction MaxSim reranking too? Load the downloaded encoder_safetensors hidden states in transformers for token-level MaxSim on your top-50 candidates.",
    ],
    linesOfCode: 22,
    typicalBaselineLoc: "~1,100 LOC custom MRL + sentence-transformers trainer",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "nomic-ai/nomic-embed-text-v1.5",
        label: "nomic-ai/nomic-embed-text-v1.5 (8 GB · mean · 8,192 ctx)",
        compute: "1× L4 / H100 (8 GB)",
        duration: "~12 min",
        estCost: "~$0.75",
        singleGpu: true,
      },
      {
        id: "baai/bge-base-en-v1.5",
        label: "baai/bge-base-en-v1.5 (4 GB · cls · 768d)",
        compute: "1× L4 / H100 (4 GB)",
        duration: "~8 min",
        estCost: "~$0.50",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-embedding-0.6b",
        label: "qwen/qwen3-embedding-0.6b (16 GB · last_token · 32K ctx)",
        compute: "1× L4 / H100 (16 GB)",
        duration: "~18 min",
        estCost: "~$1.35",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://sentence-transformers/msmarco-bm25",
        label: "MS MARCO Hard-Negative Triplets",
        source: "Hugging Face (public · config=triplet)",
        examples: "500k (query, positive, negative) triplets",
      },
    ],
    primitives: [
      {
        label: "Embeddings recipe",
        href: "/docs/training/recipes/embeddings/",
      },
      { label: "Supported encoders", href: "/docs/training/models/" },
      {
        label: "Training parameters",
        href: "/docs/reference/training-parameters/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, losses, pooling
from grad.recipes import EmbeddingRecipe

client = Grad()
dataset = client.datasets.from_hf(
    "sentence-transformers/msmarco-bm25",
    config="triplet",
    split="train",
    limit=10000,
    name="msmarco-bm25-triplets",
)

recipe = EmbeddingRecipe(
    model="nomic-ai/nomic-embed-text-v1.5",
    pool=pooling.Mean(),
    loss=losses.InfoNCE(temp=0.05),
    matryoshka_dims=[64, 128, 256, 512, 768],
    query_prefix="search_query: ",
    doc_prefix="search_document: ",
    max_seq_len=2048,
)

print(client.runs.plan(dataset=dataset, name="nomic-matryoshka-retriever", recipe=recipe))
run = client.runs.create(
    dataset=dataset, name="nomic-matryoshka-retriever", recipe=recipe, max_cost_usd=5.0
).wait()

print(f"MRR={run.eval_report.mrr:.4f} Recall@10={run.eval_report.recall_at_10:.4f}")
run.download("./nomic-matryoshka")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import MS MARCO BM25 triplets
grad datasets import hf sentence-transformers/msmarco-bm25 --config triplet --split train --limit 10000 --name msmarco-bm25-triplets

# 3. Preview cost ($0) and train with native Matryoshka dimensions
grad train --dataset msmarco-bm25-triplets --name nomic-matryoshka-retriever \\
  --recipe embedding --model nomic-ai/nomic-embed-text-v1.5 --pool mean --temp 0.05 \\
  --set matryoshka_dims='[64,128,256,512,768]' --set query_prefix='search_query: ' --set doc_prefix='search_document: ' --plan
grad train --dataset msmarco-bm25-triplets --name nomic-matryoshka-retriever \\
  --recipe embedding --model nomic-ai/nomic-embed-text-v1.5 --pool mean --temp 0.05 \\
  --set matryoshka_dims='[64,128,256,512,768]' --max-cost-usd 5 --wait

# 4. Download encoder_safetensors (loads directly in SentenceTransformer)
grad artifacts download nomic-matryoshka-retriever@latest --output ./nomic-matryoshka`,
    dryRunOutput: `Plan      nomic-matryoshka-retriever · recipe=embedding · model=nomic-ai/nomic-embed-text-v1.5
Dataset   msmarco-bm25-triplets v1 (10,000 triplets · 10% eval · select=best by mrr)
Params    matryoshka_dims=[64, 128, 256, 512, 768], pool=mean, temp=0.05, max_seq_len=2048
Memory    min_gpu_memory_gb=8 (1× L4 / H100)
Estimate  ~12 min · ~$0.75 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "Storage vs. Recall@10",
        paperReported:
          "Up to 12×–14× smaller vector index at 64–128d while preserving >97% of full-dim retrieval quality",
        templateSetup:
          "MS MARCO triplets · nomic-ai/nomic-embed-text-v1.5 · matryoshka_dims=[64,128,256,512,768]",
      },
    ],
    bibtex: `@inproceedings{kusupati2022matryoshka,
  title={Matryoshka Representation Learning},
  author={Kusupati, Aditya and others},
  booktitle={NeurIPS},
  year={2022}
}`,
  },
  {
    slug: "bge-m3",
    shortTitle: "BGE-M3",
    title: "BGE-M3: Multi-Lingual, Multi-Granularity Long-Context Embeddings",
    authors: "Chen et al. (BAAI)",
    year: 2024,
    arxivId: "2402.03216",
    arxivUrl: "https://arxiv.org/abs/2402.03216",
    category: "Embeddings, Calibration & Multimodal",
    oneLiner:
      "Fine-tune the built-in 8,192-token multilingual BGE-M3 encoder with multi-granularity Matryoshka dimensions and iterative hard-negative continued training.",
    story:
      "Most open embedding models cap out at 512 tokens and English-only corpora, forcing brittle chunking on technical docs and international traffic. BGE-M3 unified multilingual coverage across 100+ languages with an 8,192-token context window and multi-stage hard-negative curriculum training.",
    insight:
      "Start with full-encoder contrastive InfoNCE on baai/bge-m3 (native CLS pooling, 8,192-token window, multi-granularity Matryoshka dims), then run continued encoder training directly from your stage-1 encoder_safetensors artifact on mined hard negatives.",
    whyGrad:
      "baai/bge-m3 (16 GB, CLS, 8192 ctx) is now a first-class built-in encoder in grad with Cloud SKUs, MRR checkpoint selection, matryoshka_dims, and continued training directly from encoder_safetensors artifacts — zero FlagEmbedding boilerplate.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed EmbeddingRecipe on built-in baai/bge-m3 with native CLS pooling, 8,192-token context, Matryoshka dims, and continued encoder_safetensors training.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "embedding",
      model: "baai/bge-m3",
      gpuLabel: "1× L4 / H100 (16 GB)",
      minGpuMemoryGb: 16,
      hfDataset: "sentence-transformers/msmarco-bm25",
      hfConfig: "triplet",
      hfSplit: "train",
      datasetName: "msmarco-bm25-triplets",
      runName: "bge-m3-retriever",
      maxCostUsd: 5,
      estMinutes: 16,
      estUsd: 1.25,
      cliCommand:
        "grad datasets import hf sentence-transformers/msmarco-bm25 --config triplet --split train --limit 10000 --name msmarco-bm25-triplets && grad train --dataset msmarco-bm25-triplets --name bge-m3-retriever --recipe embedding --model baai/bge-m3 --pool cls --temp 0.05 --set max_seq_len=4096 --set matryoshka_dims='[256,512,1024]' --max-cost-usd 5 --wait",
      recipeNote:
        "Fine-tunes the built-in baai/bge-m3 encoder (16 GB, native CLS pooling, up to 8,192 tokens) with multi-granularity Matryoshka dims, MRR checkpoint selection, and continued encoder_safetensors training.",
    },
    walkthrough: [
      {
        title: "Fine-tune built-in baai/bge-m3 with native CLS pooling",
        explanation:
          "EmbeddingRecipe automatically uses BGE-M3's calibrated LR (1e-5) and native CLS pooling while optimizing nested 256/512/1024d slices up to 8,192 tokens.",
        gradCall:
          'EmbeddingRecipe(model="baai/bge-m3", pool=pooling.CLS(), temp=0.05, max_seq_len=4096, matryoshka_dims=[256, 512, 1024])',
      },
      {
        title:
          "Continue training from the stage-1 encoder_safetensors artifact",
        explanation:
          "Pass stage1.artifact directly as model= in a second EmbeddingRecipe run to refine on domain-specific hard negatives without starting over.",
        gradCall:
          "EmbeddingRecipe(model=stage1.artifact, temp=0.03, max_seq_len=4096)",
      },
      {
        title: "Download and serve with SentenceTransformer or FlagEmbedding",
        explanation:
          "grad selects the best checkpoint by held-out MRR and packages standard transformers + sentence-transformers pooling files.",
        gradCall:
          'client.artifacts.download("bge-m3-domain@latest", "./bge-m3-domain", format="files")',
      },
    ],
    gotchas: [
      "EmbeddingRecipe trains BGE-M3's dense and Matryoshka representations natively; if you also need BGE-M3's separate sparse lexical-weight head (SPLADE-style), attach that head downstream on the downloaded encoder weights.",
      "Lower temp from 0.05 to 0.03 during stage-2 continued training on hard negatives to sharpen top-1/MRR ranking margins.",
    ],
    linesOfCode: 24,
    typicalBaselineLoc: "~1,600 LOC FlagEmbedding BGE-M3 trainer",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "baai/bge-m3",
        label: "baai/bge-m3 (16 GB · cls · 8,192 ctx · multilingual)",
        compute: "1× L4 / H100 (16 GB)",
        duration: "~16 min",
        estCost: "~$1.25",
        singleGpu: true,
      },
      {
        id: "baai/bge-large-en-v1.5",
        label: "baai/bge-large-en-v1.5 (8 GB · cls · 1024d English)",
        compute: "1× L4 / H100 (8 GB)",
        duration: "~11 min",
        estCost: "~$0.80",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-embedding-0.6b",
        label: "qwen/qwen3-embedding-0.6b (16 GB · last_token · 32K ctx)",
        compute: "1× L4 / H100 (16 GB)",
        duration: "~18 min",
        estCost: "~$1.35",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://sentence-transformers/msmarco-bm25",
        label: "MS MARCO Hard-Negative Triplets",
        source: "Hugging Face (public · config=triplet)",
        examples: "500k (query, positive, negative) triplets",
      },
    ],
    primitives: [
      {
        label: "Embeddings recipe",
        href: "/docs/training/recipes/embeddings/",
      },
      {
        label: "Artifacts & continued training",
        href: "/docs/training/artifacts/",
      },
      { label: "Supported encoders", href: "/docs/training/models/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from grad import Grad, pooling
from grad.recipes import EmbeddingRecipe

client = Grad()
general_ds = client.datasets.from_hf(
    "sentence-transformers/msmarco-bm25", config="triplet", split="train", limit=10000, name="msmarco-bm25-triplets"
)

# Stage 1: Fine-tune built-in BGE-M3 with multi-granularity Matryoshka dims
stage1 = client.runs.create(
    dataset=general_ds,
    name="bge-m3-retriever",
    recipe=EmbeddingRecipe(
        model="baai/bge-m3",
        pool=pooling.CLS(),
        temp=0.05,
        max_seq_len=4096,
        matryoshka_dims=[256, 512, 1024],
    ),
    max_cost_usd=5.0,
).wait()
print(f"Stage 1 MRR={stage1.eval_report.mrr:.4f} nDCG@10={stage1.eval_report.ndcg_at_10:.4f}")

# Stage 2: Continued encoder training directly from the encoder_safetensors artifact
domain_ds = client.datasets.get("domain-hard-negatives")
stage2 = client.runs.create(
    dataset=domain_ds,
    name="bge-m3-domain",
    recipe=EmbeddingRecipe(model=stage1.artifact, temp=0.03, max_seq_len=4096),
    max_cost_usd=3.0,
).wait()
stage2.download("./bge-m3-domain")`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Import MS MARCO triplets and fine-tune built-in baai/bge-m3
grad datasets import hf sentence-transformers/msmarco-bm25 --config triplet --split train --limit 10000 --name msmarco-bm25-triplets
grad train --dataset msmarco-bm25-triplets --name bge-m3-retriever \\
  --recipe embedding --model baai/bge-m3 --pool cls --temp 0.05 \\
  --set max_seq_len=4096 --set matryoshka_dims='[256,512,1024]' --max-cost-usd 5 --wait

# 3. Continue training on domain hard negatives from the encoder_safetensors artifact
grad train --dataset domain-hard-negatives --name bge-m3-domain \\
  --recipe embedding --model bge-m3-retriever@latest --temp 0.03 --wait

# 4. Download the final encoder bundle
grad artifacts download bge-m3-domain@latest --output ./bge-m3-domain`,
    dryRunOutput: `Plan      bge-m3-retriever · recipe=embedding · model=baai/bge-m3
Dataset   msmarco-bm25-triplets v1 (10,000 triplets · 10% eval · select=best by mrr)
Params    matryoshka_dims=[256, 512, 1024], max_seq_len=4096, pool=cls, temp=0.05, lr=1.0e-5 (auto)
Memory    min_gpu_memory_gb=16 (1× L4 / H100)
Estimate  ~16 min · ~$1.25 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "MIRACL & BEIR Retrieval nDCG@10",
        paperReported:
          "Outperforms single-length English encoders across 100+ languages up to 8,192 tokens",
        templateSetup:
          "MS MARCO triplets · baai/bge-m3 · EmbeddingRecipe + continued encoder_safetensors training",
      },
    ],
    bibtex: `@article{chen2024bgem3,
  title={BGE M3-Embedding: Multi-Lingual, Multi-Functionality, Multi-Granularity Text Embeddings Through Self-Knowledge Distillation},
  author={Chen, Jianlv and others},
  journal={arXiv preprint arXiv:2402.03216},
  year={2024}
}`,
  },
  {
    slug: "setfit",
    shortTitle: "SetFit",
    title: "SetFit: Efficient Few-Shot Classification Without Prompts",
    authors: "Tunstall et al. (Hugging Face / Intel)",
    year: 2022,
    arxivId: "2209.11055",
    arxivUrl: "https://arxiv.org/abs/2209.11055",
    category: "Embeddings, Calibration & Multimodal",
    oneLiner:
      "Rival much larger LLMs on text classification from just 8 labeled examples per class by fine-tuning a compact encoder with contrastive pairs, then fitting a logistic head in milliseconds.",
    story:
      "When you only have 8–16 labeled examples per class, standard fine-tuning overfits immediately and few-shot LLM prompting burns 100× more latency and dollars per request. SetFit turns N labeled examples into N×(N-1)/2 contrastive same/different-class pairs to adapt a tiny encoder, then fits a convex classifier head on CPU in milliseconds.",
    insight:
      "Stage 1 generates grad.Triplet(query, positive, negatives) pairs from your few-shot labels and adapts baai/bge-base-en-v1.5 with managed EmbeddingRecipe (InfoNCE); Stage 2 embeds the few-shot texts with the downloaded encoder and fits a regularized scikit-learn LogisticRegression head.",
    whyGrad:
      "Managed EmbeddingRecipe trains Stage 1 on built-in baai/bge-base-en-v1.5 (4 GB, CLS pooling) in minutes with MRR selection, and exports a SentenceTransformer-ready encoder_safetensors bundle — or use DecisionModelRecipe on gradiated/linden-1 when you want end-to-end calibrated classification without a separate head.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "One-click managed EmbeddingRecipe handles Stage 1 contrastive encoder fine-tuning on baai/bge-base-en-v1.5; Stage 2 is a 4-line LogisticRegression fit.",
    },
    computeTier: "One-click 1× GPU",
    oneClick: {
      recipe: "embedding",
      model: "baai/bge-base-en-v1.5",
      gpuLabel: "1× L4 / H100 (4 GB)",
      minGpuMemoryGb: 4,
      hfDataset: "sentence-transformers/all-nli",
      hfConfig: "triplet",
      hfSplit: "train",
      datasetName: "setfit-contrastive-triplets",
      runName: "setfit-bge-base",
      maxCostUsd: 3,
      estMinutes: 5,
      estUsd: 0.3,
      cliCommand:
        "grad datasets import hf sentence-transformers/all-nli --config triplet --split train --limit 5000 --name setfit-contrastive-triplets && grad train --dataset setfit-contrastive-triplets --name setfit-bge-base --recipe embedding --model baai/bge-base-en-v1.5 --pool cls --temp 0.05 --epochs 2 --max-cost-usd 3 --wait",
      recipeNote:
        "Runs SetFit Stage 1 contrastive encoder fine-tuning on built-in baai/bge-base-en-v1.5 (4 GB, CLS pooling, MRR selection); download encoder_safetensors to fit the Stage 2 LogisticRegression head in milliseconds.",
    },
    walkthrough: [
      {
        title: "Build contrastive grad.Triplet pairs from 8 examples per class",
        explanation:
          "Pair same-class texts as positives and different-class texts as negatives to multiply few-shot supervision quadratically.",
        gradCall:
          'Triplet(query=a["text"], positive=b["text"], negatives=[c["text"]])',
      },
      {
        title:
          "Stage 1: Adapt baai/bge-base-en-v1.5 with managed EmbeddingRecipe",
        explanation:
          "Train 2 epochs of InfoNCE (temp=0.05) on the built-in 4 GB encoder; grad selects the best checkpoint by held-out MRR.",
        gradCall:
          'EmbeddingRecipe(model="baai/bge-base-en-v1.5", pool=pooling.CLS(), temp=0.05, epochs=2)',
      },
      {
        title:
          "Stage 2: Download encoder_safetensors and fit LogisticRegression",
        explanation:
          "Load the downloaded encoder with SentenceTransformer and fit a regularized linear head in milliseconds on CPU (or use DecisionModelRecipe on gradiated/linden-1 for calibrated probabilities).",
        gradCall:
          "model = SentenceTransformer(str(enc_dir)); clf = LogisticRegression(C=1.0).fit(model.encode(texts), labels)",
      },
    ],
    gotchas: [
      "Keep Stage-1 epochs small (1–2 epochs over generated pairs) so the encoder doesn't overfit an 8-shot training set.",
      "Need calibrated probabilities and multi-question scoring out of the box without managing a separate sklearn head? Train DecisionModelRecipe on gradiated/linden-1 instead.",
    ],
    linesOfCode: 28,
    typicalBaselineLoc: "~500 LOC SetFitTrainer + sentence-transformers glue",
    mode: "Managed recipe",
    entrypoint: "cli",
    models: [
      {
        id: "baai/bge-base-en-v1.5",
        label: "baai/bge-base-en-v1.5 (recommended · 4 GB · cls)",
        compute: "1× L4 / H100 (4 GB)",
        duration: "~5 min",
        estCost: "~$0.30",
        singleGpu: true,
      },
      {
        id: "baai/bge-small-en-v1.5",
        label: "baai/bge-small-en-v1.5 (ultra-fast · 4 GB · cls)",
        compute: "1× L4 / H100 (4 GB)",
        duration: "~3 min",
        estCost: "~$0.20",
        singleGpu: true,
      },
      {
        id: "gradiated/linden-1",
        label: "gradiated/linden-1 (DecisionModelRecipe alternative)",
        compute: "1× L4 / H100",
        duration: "~6 min",
        estCost: "~$0.40",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://SetFit/sst2",
        label: "SST-2 Few-Shot (8 examples/class)",
        source: "Hugging Face (public)",
        examples: "16 few-shot train / 872 eval",
      },
      {
        id: "hf://sentence-transformers/all-nli",
        label: "All-NLI Contrastive Triplets (one-click)",
        source: "Hugging Face (public · config=triplet)",
        examples: "557k contrastive triplets",
      },
    ],
    primitives: [
      {
        label: "Embeddings recipe",
        href: "/docs/training/recipes/embeddings/",
      },
      {
        label: "Decision models",
        href: "/docs/training/recipes/decision-model/",
      },
      { label: "Artifacts & download", href: "/docs/training/artifacts/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from datasets import load_dataset
from sentence_transformers import SentenceTransformer
from sklearn.linear_model import LogisticRegression
from grad import Grad, Triplet, pooling
from grad.recipes import EmbeddingRecipe

client = Grad()
rows = list(load_dataset("SetFit/sst2", split="train"))
pos = [r["text"] for r in rows if r["label"] == 1][:8]
neg = [r["text"] for r in rows if r["label"] == 0][:8]

# Build quadratic contrastive triplets from just 8 examples per class
triplets = [
    Triplet(query=a, positive=b, negatives=neg[:4]) for a in pos for b in pos if a != b
] + [
    Triplet(query=a, positive=b, negatives=pos[:4]) for a in neg for b in neg if a != b
]
dataset = client.datasets.push("setfit-sst2-8shot", triplets)

# Stage 1: Managed contrastive encoder adaptation on built-in baai/bge-base-en-v1.5
run = client.runs.create(
    dataset=dataset,
    name="setfit-bge-base",
    recipe=EmbeddingRecipe(model="baai/bge-base-en-v1.5", pool=pooling.CLS(), temp=0.05, epochs=2),
    max_cost_usd=3.0,
).wait()

# Stage 2: Fit a regularized logistic head on CPU in milliseconds
enc_dir = run.download("./setfit-bge-base")
encoder = SentenceTransformer(str(enc_dir))
clf = LogisticRegression(C=1.0).fit(encoder.encode(pos + neg), [1] * len(pos) + [0] * len(neg))
print("Probabilities:", clf.predict_proba(encoder.encode(["Surprisingly witty and crisp."])))`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. One-click Stage 1 contrastive encoder training via CLI
grad datasets import hf sentence-transformers/all-nli --config triplet --split train --limit 5000 --name setfit-contrastive-triplets
grad train --dataset setfit-contrastive-triplets --name setfit-bge-base \\
  --recipe embedding --model baai/bge-base-en-v1.5 --pool cls --temp 0.05 --epochs 2 --max-cost-usd 3 --wait

# 3. Download encoder_safetensors for fast CPU Stage 2 classification
grad artifacts download setfit-bge-base@latest --output ./setfit-bge-base`,
    dryRunOutput: `Plan      setfit-bge-base · recipe=embedding · model=baai/bge-base-en-v1.5
Dataset   setfit-contrastive-triplets v1 (5,000 triplets · 10% eval · select=best by mrr)
Params    pool=cls, temp=0.05, epochs=2, lr=2.0e-5 (auto)
Memory    min_gpu_memory_gb=4 (1× L4 / H100)
Estimate  ~5 min · ~$0.30 · warnings: 0`,
    benchmarks: [
      {
        benchmark: "8-shot RAFT / SST-2 accuracy",
        paperReported:
          "Matches GPT-3 175B few-shot accuracy at 1,600× smaller model size",
        templateSetup:
          "SST-2 8-shot · EmbeddingRecipe(baai/bge-base-en-v1.5) + CPU LogisticRegression",
      },
    ],
    bibtex: `@article{tunstall2022setfit,
  title={Efficient Few-Shot Learning Without Prompts},
  author={Tunstall, Lewis and others},
  journal={arXiv preprint arXiv:2209.11055},
  year={2022}
}`,
  },
  {
    slug: "sayself",
    shortTitle: "SaySelf",
    title:
      "SaySelf: Teaching LLMs Calibrated Verbalized Confidence via Brier RL",
    authors: "Xu et al.",
    year: 2024,
    arxivId: "2405.20974",
    arxivUrl: "https://arxiv.org/abs/2405.20974",
    category: "Embeddings, Calibration & Multimodal",
    oneLiner:
      "Eliminate LLM overconfidence by training the model with a strictly proper Brier-score RL reward so its stated confidence matches its true empirical accuracy.",
    story:
      "Ask any out-of-the-box LLM 'How confident are you (0–100%)?' and it answers '95%' whether it is right 95% of the time or 40% of the time. SaySelf trains models to emit calibrated verbalized confidence + brief uncertainty rationales using a strictly proper Brier reward — turning the LLM itself into an honest abstention gate.",
    insight:
      "Parse each rollout's predicted confidence p in [0, 1] and answer correctness y in {0, 1}, and assign the strictly proper Brier reward R = 1 - (p - y)^2 (maximized uniquely when p equals the true probability of correctness) inside group-relative RL.",
    whyGrad:
      "A 6-line Scorer computes the strictly proper Brier reward inside Environment, grad.with_advantages(..., kl=KL(...)) builds group-normalized advantages with reference KL control, and losses.StableReinforce() trains on 1× GPU in 28 lines.",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Strictly proper Brier Scorer + Environment + StableReinforce turns confidence calibration into a clean 28-line Trainer loop.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Write a strictly proper Brier Scorer",
        explanation:
          "Parse Confidence: p in [0, 1], verify answer correctness y in {0, 1}, and return 1 - (p - y)^2 (or -0.5 for missing confidence tags).",
        gradCall: 'Rubric([Scorer("brier", fn=brier_reward)])',
      },
      {
        title: "Sample groups and shape advantages with reference KL",
        explanation:
          "Roll out G=8 completions per question via env.rollout_groups(trainer, ...) and pass kl=KL(trainer, coef=0.02, weights='base') to keep QA accuracy sharp.",
        gradCall:
          'grad.with_advantages(groups, advantages.GroupStd(), kl=KL(trainer, coef=0.02, weights="base"))',
      },
      {
        title: "Step with StableReinforce and track calibration rewards",
        explanation:
          "Update with losses.StableReinforce(clip_low=0.2, clip_high=0.28) and optim.AdamW(lr='auto', objective='rl'), logging Brier reward live to grad trainers watch.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.StableReinforce(clip_low=0.2, clip_high=0.28))",
      },
    ],
    gotchas: [
      "Give a clear negative penalty (-0.5) for unparseable confidence tags so the model never dodges calibration by omitting the score.",
      "Need calibrated numerical probabilities without verbalized text generation? Use DecisionModelRecipe on gradiated/linden-1 for native temperature-calibrated scoring heads.",
    ],
    linesOfCode: 28,
    typicalBaselineLoc: "~950 LOC two-stage calibration + PPO pipeline",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~20 min",
        estCost: "~$1.75",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast iteration · 20 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~11 min",
        estCost: "~$0.95",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-14b",
        label: "qwen/qwen3-14b (stronger factual base · 56 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~32 min",
        estCost: "~$3.10",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://mandarjoshi/trivia_qa",
        label: "TriviaQA (Calibrated QA)",
        source: "Hugging Face (public · config=rc.nocontext)",
        examples: "15,000 factual QA prompts",
      },
    ],
    primitives: [
      { label: "Interactive Trainer", href: "/docs/training/custom-loops/" },
      { label: "Rubrics & Scorers", href: "/docs/training/rubrics/" },
      {
        label: "Decision models (calibration)",
        href: "/docs/training/recipes/decision-model/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import re
from datasets import load_dataset
import grad
from grad import Environment, Grad, KL, Rubric, Scorer, Task, Trajectory, adapters, advantages, losses, optim

CONF_RE = re.compile(r"Confidence:\\s*(0?\\.\\d+|1(?:\\.0+)?)")

def brier_reward(traj: Trajectory) -> float:
    m = CONF_RE.search(traj.text)
    if not m:
        return -0.5  # format penalty
    p = max(0.0, min(1.0, float(m.group(1))))
    y = 1.0 if str(traj.expected_output).lower() in traj.text.lower() else 0.0
    return 1.0 - (p - y) ** 2  # strictly proper scoring rule

rows = list(load_dataset("mandarjoshi/trivia_qa", "rc.nocontext", split="train[:512]"))
tasks = [Task(id=f"qa-{i}", prompt=r["question"], expected_output=r["answer"]["value"]) for i, r in enumerate(rows)]
env = Environment(
    rubric=Rubric([Scorer("brier", fn=brier_reward)]),
    tasks=tasks,
    max_turns=1,
    system_prompt="Answer briefly and end with 'Confidence: <0.00-1.00>'.",
)

client = Grad()
with client.trainers.create(
    "qwen/qwen3-8b", name="sayself-brier", max_cost_usd=6.0, adapter=adapters.LoRA(rank=32)
) as trainer:
    for start in range(0, len(tasks), 16):
        groups = env.rollout_groups(trainer, tasks[start : start + 16], group_size=8, max_tokens=192, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupStd(), kl=KL(trainer, coef=0.02, weights="base"))
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.StableReinforce(clip_low=0.2, clip_high=0.28))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        trainer.log_metrics(opt.result().step, {"brier_reward": grad.mean_reward(groups), "loss": fb.result().loss})
    artifact = trainer.export(name="sayself-calibrated-8b").result().artifact
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Launch SaySelf Brier-score RL training
python train.py

# 3. Monitor live Brier reward and KL curves
grad trainers watch sayself-brier`,
    dryRunOutput: `Trainer   trn_5a8e2c4b9f1d6037e2a4b810 · sayself-brier (running)
Model     qwen/qwen3-8b · LoRA(rank=32) · StableReinforce · KL(coef=0.02)
Step 001  brier_reward=0.514  kl_ref=0.0018  loss=-0.0241
Step 016  brier_reward=0.692  kl_ref=0.0124  loss=-0.0148
Step 032  brier_reward=0.768  kl_ref=0.0161  loss=-0.0094
Exported  sayself-calibrated-8b@2026-12-01-1 (peft_lora · 1× H100 · ~$1.75)`,
    benchmarks: [
      {
        benchmark: "Expected Calibration Error (ECE)",
        paperReported:
          "Cuts verbalized ECE by >50% across HotpotQA & TriviaQA while holding QA accuracy",
        templateSetup:
          "TriviaQA · qwen/qwen3-8b · Brier Scorer + StableReinforce + KL(0.02)",
      },
    ],
    bibtex: `@inproceedings{xu2024sayself,
  title={SaySelf: Teaching LLMs to Express Confidence with Self-Reflective Rationales},
  author={Xu, Tianyang and others},
  booktitle={EMNLP},
  year={2024}
}`,
  },
  {
    slug: "vlm-grpo",
    shortTitle: "Visual-RFT / VLM GRPO",
    title:
      "Visual-RFT: Multimodal Reinforcement Fine-Tuning with Verifiable IoU Rewards",
    authors: "Liu et al.",
    year: 2025,
    arxivId: "2503.01785",
    arxivUrl: "https://arxiv.org/abs/2503.01785",
    category: "Embeddings, Calibration & Multimodal",
    oneLiner:
      "Extend GRPO to built-in Vision-Language Models using content-addressed MediaObject uploads and verifiable IoU rewards — boosting few-shot visual grounding from tiny labeled sets.",
    story:
      "Multimodal fine-tuning normally relies on giant SFT datasets that overfit brittle bounding-box phrasing. Visual-RFT showed that applying group-relative RL directly to VLMs with verifiable Intersection-over-Union (IoU) and format rewards outperforms SFT by +10–24 points in few-shot object detection and UI grounding.",
    insight:
      "Upload each image once via client.media.upload() (content-addressed by SHA-256), pass media_obj.to_content_part() inside multimodal Task messages, sample G=8 reasoning + bounding-box rollouts per image, grade each rollout with verifiable IoU + JSON format reward, and update the VLM LoRA + multimodal projector with StableReinforce.",
    whyGrad:
      "client.media.upload() returns a MediaObject with .to_content_part() (for chats/Tasks) and .to_media_item() (for raw token Datums), and adapters.LoRA(rank=32, train_multimodal_projector=True) trains directly on built-in single-GPU VLMs like qwen/qwen3.5-4b (28 GB) and google/gemma-4-e4b-it (32 GB).",
    smoothness: {
      rating: "Effortless",
      verdict:
        "Content-addressed MediaObject uploads + built-in Qwen3.5 / Gemma 4 VLM trainers make multimodal RL identical to text RL in 33 lines.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Upload images once via content-addressed client.media.upload()",
        explanation:
          "Each image uploads once (deduplicated by SHA-256) and returns a MediaObject whose .to_content_part() attaches grad://media/med_... cleanly to Task messages (or .to_media_item() for raw Datums).",
        gradCall:
          "media_obj = client.media.upload(image_bytes); part = media_obj.to_content_part()",
      },
      {
        title: "Open a built-in single-GPU VLM trainer with projector LoRA",
        explanation:
          "Train qwen/qwen3.5-4b (28 GB) or google/gemma-4-e4b-it (32 GB, text+image+audio) with train_multimodal_projector=True while keeping the vision encoder frozen.",
        gradCall:
          'client.trainers.create("qwen/qwen3.5-4b", name="visual-rft-coco", max_cost_usd=6.0, adapter=adapters.LoRA(rank=32, train_multimodal_projector=True))',
      },
      {
        title: "Roll out G=8 grounding attempts and step with StableReinforce",
        explanation:
          "Score predicted boxes with verifiable IoU (0.9 weight) + valid JSON format (0.1 weight), compute GroupStd advantages, and log IoU curves live to grad trainers watch.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.StableReinforce(clip_low=0.2, clip_high=0.28))",
      },
    ],
    gotchas: [
      "Keep a small format reward (0.1 for valid JSON [x1, y1, x2, y2]) so early rollouts have non-zero group variance before IoU climbs.",
      "Always upload repeated images once via client.media.upload() instead of re-sending base64 bytes on every rollout — media_id refs keep network payloads tiny across group_size=8.",
    ],
    linesOfCode: 33,
    typicalBaselineLoc: "~1,900 LOC custom VLM processor + distributed GRPO",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3.5-4b",
        label: "qwen/qwen3.5-4b (recommended · 28 GB · text+image)",
        compute: "1× H100 (80 GB)",
        duration: "~22 min",
        estCost: "~$1.95",
        singleGpu: true,
      },
      {
        id: "google/gemma-4-e4b-it",
        label: "google/gemma-4-e4b-it (32 GB · text+image+audio)",
        compute: "1× H100 (80 GB)",
        duration: "~24 min",
        estCost: "~$2.15",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3.5-9b",
        label: "qwen/qwen3.5-9b (higher grounding precision · 40 GB)",
        compute: "1× H100 (80 GB)",
        duration: "~32 min",
        estCost: "~$3.10",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hf://laolao77/ViRFT_COCO_base65",
        label: "Visual-RFT COCO Few-Shot Grounding",
        source: "Hugging Face (public)",
        examples: "Few-shot object grounding + IoU boxes",
      },
    ],
    primitives: [
      {
        label: "Multimodal Trainer & MediaObject",
        href: "/docs/training/custom-loops/",
      },
      { label: "Supported VLM models", href: "/docs/training/models/" },
      { label: "Rubrics & Scorers", href: "/docs/training/rubrics/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import json, re
import grad
from grad import Environment, Grad, Rubric, Scorer, Task, Trajectory, adapters, advantages, losses, optim

BOX_RE = re.compile(r"\\[\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*\\d+\\s*\\]")

def bbox_iou(traj: Trajectory) -> float:
    m = BOX_RE.search(traj.text)
    if not m:
        return 0.0
    x1, y1, x2, y2 = json.loads(m.group(0))
    gx1, gy1, gx2, gy2 = traj.expected_output
    inter = max(0, min(x2, gx2) - max(x1, gx1)) * max(0, min(y2, gy2) - max(y1, gy1))
    union = max(1, (x2 - x1) * (y2 - y1) + (gx2 - gx1) * (gy2 - gy1) - inter)
    return inter / union

client = Grad()
tasks = []
for i, ex in enumerate(load_coco_grounding_examples("laolao77/ViRFT_COCO_base65", limit=256)):
    media = client.media.upload(ex["image_bytes"])  # content-addressed MediaObject (med_...)
    tasks.append(
        Task(
            id=f"coco-{i}",
            messages=[{"role": "user", "content": [
                {"type": "text", "text": f"Locate {ex['category']} and return JSON [x1,y1,x2,y2]."},
                media.to_content_part(),
            ]}],
            expected_output=ex["gt_box"],
        )
    )

env = Environment(
    rubric=Rubric([Scorer("iou", fn=bbox_iou, weight=0.9), Scorer("fmt", fn=lambda t: float(bool(BOX_RE.search(t.text))), weight=0.1)]),
    tasks=tasks,
    max_turns=1,
)
with client.trainers.create(
    "qwen/qwen3.5-4b",
    name="visual-rft-coco",
    max_cost_usd=6.0,
    adapter=adapters.LoRA(rank=32, train_multimodal_projector=True),
) as trainer:
    for start in range(0, len(tasks), 16):
        groups = env.rollout_groups(trainer, tasks[start : start + 16], group_size=8, max_tokens=384, temperature=1.0)
        batch = grad.with_advantages(groups, advantages.GroupStd())
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.StableReinforce(clip_low=0.2, clip_high=0.28))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        trainer.log_metrics(opt.result().step, {"mean_iou_reward": grad.mean_reward(groups), "loss": fb.result().loss})
    ckpt = trainer.save_state("vlm-grpo-final").result().checkpoint
    artifact = ckpt.promote(name="visual-rft-qwen35-4b")
    print(artifact.ref)`,
    cliQuickstart: `# 1. Sign in via OAuth 2.1
grad login

# 2. Launch multimodal Visual-RFT GRPO on qwen/qwen3.5-4b (or google/gemma-4-e4b-it)
python train.py

# 3. Watch live IoU reward and step telemetry
grad trainers watch visual-rft-coco

# 4. Download the promoted multimodal LoRA artifact
grad artifacts download visual-rft-qwen35-4b@latest --output ./visual-rft-qwen35-4b`,
    dryRunOutput: `Media     Uploaded 256 unique images (SHA-256 deduplicated → grad://media/med_...)
Trainer   trn_8f2a6c4e1b9d3075a6c1e842 · visual-rft-coco (running)
Model     qwen/qwen3.5-4b · LoRA(rank=32, train_multimodal_projector=True) · group_size=8
Step 001  mean_iou_reward=0.312  loss=-0.0315
Step 008  mean_iou_reward=0.584  loss=-0.0192
Step 016  mean_iou_reward=0.718  loss=-0.0114
Promoted  visual-rft-qwen35-4b@2026-12-01-1 (peft_lora · 1× H100 · ~$1.95)`,
    benchmarks: [
      {
        benchmark: "Few-shot COCO & LVIS mAP",
        paperReported:
          "+10 to +24 pts over multimodal SFT on 1-shot & few-shot grounding",
        templateSetup:
          "ViRFT_COCO_base65 · qwen/qwen3.5-4b · MediaObject + train_multimodal_projector=True + IoU StableReinforce",
      },
    ],
    bibtex: `@article{liu2025visualrft,
  title={Visual-RFT: Visual Reinforcement Fine-Tuning},
  author={Liu, Ziyu and others},
  journal={arXiv preprint arXiv:2503.01785},
  year={2025}
}`,
  },
];

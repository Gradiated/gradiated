import type { PaperGuide } from "./types";

export const agentsToolsPapers: PaperGuide[] = [
  {
    slug: "search-r1",
    shortTitle: "Search-R1",
    title:
      "Search-R1: Training LLMs to Reason and Leverage Search Engines with RL",
    authors: "Jin et al.",
    year: 2025,
    arxivId: "2503.09516",
    arxivUrl: "https://arxiv.org/abs/2503.09516",
    category: "Agents & Tool Use",
    oneLiner:
      "Teach an LLM when to stop thinking, issue multi-hop search queries, and synthesize live retrieved passages using outcome-only RL with strict retrieved-token masking.",
    story:
      "Classic RAG runs retrieval once before generation and hopes the top-k passages cover every hop of a complex question. When teams first tried multi-turn search RL, policy gradients backpropagated straight through retrieved Wikipedia text — causing models to hallucinate fake documents and collapse within dozens of steps. Search-R1 showed outcome-only RL learns sharp multi-hop search strategies as long as retrieved tokens never enter the policy loss.",
    insight:
      "Put the search engine inside the multi-turn rollout loop as a callable tool, mask every retrieved observation token to weight $0.0$ so policy gradients update only query formulation and final synthesis, and compact verbose earlier tool outputs before long multi-hop traces exceed context.",
    whyGrad:
      "`ToolsEnvironment` with `MCP.http()` connects your live retrieval service with zero custom protocol glue, `ContextCompactor` keeps multi-hop tool histories within budget, and every tool/observation turn is automatically masked to weight `0.0` in `Datum.from_trajectory()`.",
    whenToUse:
      "Use Search-R1 when your agent must decide *when* to query a search index, formulate multi-hop queries, and synthesize answers across retrieved passages. If a single fixed RAG lookup before generation already covers your queries, prompting or plain SFT on retrieved context is cheaper.",
    relatedPapers: [
      {
        slug: "toolformer",
        note: "Learns single-turn tool insertions via self-supervised NLL filtering and SFT rather than multi-turn RL.",
      },
      {
        slug: "archer",
        note: "Adds hierarchical turn-level value baselines and replay for longer-horizon multi-turn coding/web agents.",
      },
      {
        slug: "grpo",
        note: "Provides the underlying critic-free group advantage formulation that Search-R1 pairs with retrieved-token loss masking.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "`ToolsEnvironment` + `MCP.http()` + `ContextCompactor` handle multi-hop tool calling, observation masking, and context compaction out of the box.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Attach your search index via MCP.http() and ContextCompactor",
        explanation:
          "Connect a local or remote MCP search server with MCP.http(), prefix its tools, and attach ContextCompactor(strategy='truncate_tools') to bound multi-hop history. Connecting the retriever over `MCP.http()` with context compaction keeps multi-hop tool traces bounded inside the context window.",
        gradCall:
          "ToolsEnvironment(mcp=MCP.http('http://127.0.0.1:8000/mcp', prefix='wiki_'), compaction=compactor, ...)",
      },
      {
        title: "Score only the final answer with an outcome-only Rubric",
        explanation:
          "Attach a normalized exact-match Scorer on traj.text — no gold intermediate search queries required. Grading only the final answer removes the need to annotate gold intermediate search queries.",
        gradCall: "Rubric([Scorer('em', fn=exact_match)])",
      },
      {
        title: "Roll out multi-hop trajectories with auto-masked tool turns",
        explanation:
          "env.rollout_groups() runs up to max_turns=4 tool hops in parallel and records exact TokenSegments where tool outputs carry weight 0.0. Masking tool-response `TokenSegments` ensures policy gradients update only the model's queries and synthesis.",
        gradCall:
          "env.rollout_groups(trainer, tasks=chunk, group_size=8, max_turns=4, max_tokens=512)",
      },
      {
        title: "Pipeline masked PPO + initial-weight KL and log metrics",
        explanation:
          "Center group rewards with grad.with_advantages(..., kl=KL(trainer, coef=0.001, weights='initial')) and stream mean_turns + reward to grad trainers watch. Logging `mean_turns` alongside exact-match reward shows whether the policy learns concise search strategies instead of spamming queries.",
        gradCall:
          "trainer.forward_backward(batch, loss=losses.PPO(clip_low=0.2, clip_high=0.2))",
      },
    ],
    gotchas: [
      "Keep search server latency under 50 ms so high-concurrency rollouts (max_concurrency=32) don't idle the GPU trainer.",
      "Use ContextCompactor(strategy='truncate_tools') when top-k passages are long — compaction automatically starts a fresh TokenSegment so token alignment stays exact.",
      "Confirm that every retrieved `<information>` or tool-response token carries `weight = 0.0` before stepping: letting RL gradients flow into retrieved passages causes the policy to hallucinate fake search results.",
    ],
    linesOfCode: 44,
    typicalBaselineLoc: "~1,900 LOC custom vLLM + multi-turn search worker",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~42 min",
        estCost: "~$3.35",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~19 min",
        estCost: "~$1.50",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "PeterJinGo/nq_hotpotqa_train",
        label: "NQ + HotpotQA Multi-Hop QA",
        source: "Hugging Face (public)",
        sourceUrl:
          "https://huggingface.co/datasets/PeterJinGo/nq_hotpotqa_train",
        sourceLabel: "Hugging Face",
        examples: "169,615 single & multi-hop QA pairs",
      },
    ],
    primitives: [
      {
        label: "ToolsEnvironment, MCP & Compaction",
        href: "/docs/training/environments/",
      },
      { label: "RL for agents", href: "/docs/training/recipes/rl-agents/" },
      { label: "Custom loops", href: "/docs/training/custom-loops/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import re
import grad
from grad import ContextCompactor, Grad, KL, MCP, Rubric, Scorer, Task, ToolsEnvironment, Trajectory, adapters, advantages, losses, optim

def exact_match(traj: Trajectory) -> float:
    pred = re.sub(r"\\W+", " ", traj.text.lower()).strip()
    gold = re.sub(r"\\W+", " ", str(traj.expected_output or "").lower()).strip()
    return 1.0 if bool(gold) and gold in pred else 0.0

client = Grad()
ds = client.datasets.from_hf("PeterJinGo/nq_hotpotqa_train", split="train", prompt="question", answer="golden_answers", limit=2560)
tasks = [Task(id=str(i), prompt=r["messages"][0]["content"], expected_output=r["expected_output"]) for i, r in enumerate(ds.records())]

compactor = ContextCompactor(max_context_tokens=8192, compact_at=0.8, keep_recent_turns=4, max_tool_output_chars=1200, strategy="truncate_tools")
total_steps = 80

with (
    MCP.http("http://127.0.0.1:8000/mcp", prefix="wiki_") as wiki_mcp,
    client.trainers.create(
        model="qwen/qwen3-8b",
        name="search-r1-mcp",
        adapter=adapters.LoRA(rank=32),
        total_steps=total_steps,
        max_cost_usd=12.0,
    ) as trainer,
):
    env = ToolsEnvironment(
        mcp=wiki_mcp,
        compaction=compactor,
        rubric=Rubric([Scorer("em", fn=exact_match)]),
        max_turns=4,
        system_prompt="Use wiki_search for multi-hop lookup, then give a concise final answer.",
    )
    for step in range(1, total_steps + 1):
        chunk = tasks[((step - 1) * 32) % len(tasks) : ((step - 1) * 32) % len(tasks) + 32]
        groups = env.rollout_groups(trainer, tasks=chunk, group_size=8, max_turns=4, max_tokens=512, temperature=1.0, max_concurrency=32)
        batch = grad.with_advantages(groups, advantages.GroupStd(), kl=KL(trainer, coef=0.001, weights="initial"))
        if not batch:
            continue
        fb = trainer.forward_backward(batch, loss=losses.PPO(clip_low=0.2, clip_high=0.2))
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"em": grad.mean_reward(groups), "turns": batch.metrics["mean_turns"], "loss": fb_res.loss})
    artifact = trainer.export(name="search-r1-mcp").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch search-r1-mcp`,
    dryRunOutput: `Trainer   search-r1-mcp · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   PeterJinGo/nq_hotpotqa_train (2,560 QA tasks) · MCP.http + ContextCompactor
Loss      losses.PPO(clip=0.2) + KL(coef=0.001, weights='initial') · tool tokens auto-masked
Budget    max_cost_usd=$12.00 · total_steps=80 · est. ~42 min (~$3.35)`,
    benchmarks: [
      {
        benchmark: "7-Dataset QA Average EM",
        paperReported:
          "+26% relative EM gain over single-shot RAG and IRCoT on Qwen2.5-7B",
        templateSetup:
          "qwen/qwen3-8b · ToolsEnvironment + MCP.http · group_size=8 · max_turns=4",
      },
    ],
    benchmarkCharts: [
      {
        metric: "7-Dataset QA Average EM",
        context: "Qwen2.5-7B-Instruct (Search-R1 vs. single-shot RAG)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Single-shot RAG",
        baselineValue: 32.1,
        methodLabel: "Search-R1 (RL + Search)",
        methodValue: 40.5,
        deltaLabel: "+26% relative",
      },
      {
        metric: "HotpotQA Multi-Hop EM",
        context: "Qwen2.5-7B-Instruct (Search-R1 vs. IRCoT)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "IRCoT baseline",
        baselineValue: 29.6,
        methodLabel: "Search-R1",
        methodValue: 43.3,
        deltaLabel: "+13.7 pts",
      },
    ],
    bibtex: `@article{jin2025searchr1,
  title={Search-R1: Training LLMs to Reason and Leverage Search Engines with Reinforcement Learning},
  author={Jin, Bowen and others},
  journal={arXiv preprint arXiv:2503.09516},
  year={2025}
}`,
  },
  {
    slug: "score",
    shortTitle: "SCoRe",
    title: "SCoRe: Training LLMs to Self-Correct via Multi-Turn RL",
    authors: "Kumar et al. (Google DeepMind)",
    year: 2024,
    arxivId: "2409.12917",
    arxivUrl: "https://arxiv.org/abs/2409.12917",
    category: "Agents & Tool Use",
    oneLiner:
      "Train genuine intrinsic self-correction without sandbagging Turn 1 by applying turn-dependent KL penalties and a Turn-2 progress bonus across two-turn RL rollouts.",
    story:
      "Naive two-turn self-correction RL suffers an infamous reward hack: if you reward improvement from Turn 1 to Turn 2, the policy intentionally flunks Turn 1 just to harvest the self-correction bonus on Turn 2. SCoRe stops sandbagging cold by decoupling KL regularization per turn.",
    insight:
      "Pin Turn 1 tightly to the initial policy ($\\beta_1 = 0.20$) while giving Turn 2 freedom to adapt ($\\beta_2 = 0.01$), and shape the two-turn reward as $$R = r_2 + \\alpha (r_2 - r_1)$$ so Turn 2 genuinely repairs real Turn-1 slips instead of sandbagging Turn 1.",
    whyGrad:
      "`Snapshot.sample({'continue': {'tokens': ..., 'messages': [...]}})` extends Turn 1 into Turn 2 with exact token continuity, `trainer.forward(..., weights='initial')` scores reference logprobs across both turns at once, and a 15-line `losses.CustomLoss` applies $\\beta_1$ vs. $\\beta_2$ across the exact Turn-1 boundary index.",
    whenToUse:
      "Use SCoRe when you want a model to genuinely self-correct its own wrong first attempt without external execution feedback, and naive two-turn SFT or RL causes the model to sandbag Turn 1. If an external verifier (unit tests, compiler) is available at test time, multi-turn sandbox RL (`archer`) is stronger.",
    relatedPapers: [
      {
        slug: "grpo",
        note: "Optimizes single-turn reasoning without explicit two-turn KL anchoring or progress-reward shaping.",
      },
      {
        slug: "archer",
        note: "Targets multi-turn interactive environments with external observations rather than intrinsic self-correction.",
      },
      {
        slug: "s1",
        note: "Extends single-turn thinking via inference-time 'Wait' budget forcing instead of training explicit two-turn revision.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Multi-turn `{'continue': ...}` sampling + `weights='initial'` forward pass + `losses.CustomLoss` make per-turn KL penalties crystal clear.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Sample Turn 1 and continue into Turn 2 with exact token continuity",
        explanation:
          "Use snap.sample({'continue': {'tokens': t1_tokens, 'messages': [retry_msg]}}) so Turn 2 reuses Turn 1's exact token prefix and records the split boundary. Continuing Turn 2 from Turn 1's exact token IDs prevents retokenization boundaries from breaking log-probability alignment.",
        gradCall:
          "snap.sample([{'continue': {'tokens': full_t1, 'messages': [RETRY_MSG]}}], num_samples=1, max_tokens=512)",
      },
      {
        title: "Grade both turns locally and shape progress reward",
        explanation:
          "Evaluate $r_1$ and $r_2$ with `validators.MathEquivalence()` and center $r_2 + 2.0\\,(r_2 - r_1)$ per prompt group using `advantages.GroupMean()`. Shaping progress reward with $r_2 + \\alpha(r_2 - r_1)$ rewards genuine error recovery while penalizing regressions.",
        gradCall: "reward = r2 + 2.0 * (r2 - r1)",
      },
      {
        title: "Apply turn-dependent KL weights (beta_t1=0.20, beta_t2=0.01)",
        explanation:
          "Score ref_lps with trainer.forward(datums, weights='initial') and split Turn 1 vs. Turn 2 by token index inside SCoReLoss(losses.CustomLoss). Applying a strong KL penalty on Turn 1 and a loose KL penalty on Turn 2 prevents Turn-1 sandbagging.",
        gradCall:
          "trainer.forward_backward(datums, loss=SCoReLoss(ref_lps, split_idxs, beta_t1=0.20, beta_t2=0.01))",
      },
    ],
    gotchas: [
      "Always log Turn-1 accuracy and Turn-2 accuracy separately to trainer.log_metrics() — Turn 1 must never drop while Turn 2 rises.",
      "Warm up for 20–50 steps with alpha=0.0 before enabling alpha=2.0 on weaker base models.",
      "Track both wrong-to-right and right-to-wrong flip rates between Turn 1 and Turn 2: if right-to-wrong flips exceed 2%, increase the Turn-1 KL anchor `beta_t1` so the model stops second-guessing correct first answers.",
    ],
    linesOfCode: 68,
    typicalBaselineLoc: "~1,400 LOC two-stage multi-turn PPO pipeline",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~38 min",
        estCost: "~$3.05",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~18 min",
        estCost: "~$1.45",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "hendrycks/competition_math",
        label: "MATH Competition Problems",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/hendrycks/competition_math",
        sourceLabel: "Hugging Face",
        examples: "7,500 train / 5,000 test",
      },
    ],
    primitives: [
      {
        label: "Custom loops & CustomLoss",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "Advanced objectives",
        href: "/docs/training/advanced-objectives/",
      },
      { label: "Rubrics & validators", href: "/docs/training/rubrics/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import statistics, torch
import grad
from grad import Datum, Grad, adapters, advantages, losses, optim, validators

RETRY_MSG = {"role": "user", "content": "Review your previous attempt, fix any mistakes, and write the final answer in \\\\boxed{...}."}

class SCoReLoss(losses.CustomLoss):
    def __init__(self, ref_lps, split_idxs: list[int], beta_t1: float = 0.20, beta_t2: float = 0.01):
        self.ref_lps, self.split_idxs, self.beta_t1, self.beta_t2 = ref_lps, split_idxs, beta_t1, beta_t2

    def compute(self, data, out):
        terms = []
        for i, (d, split_idx) in enumerate(zip(data, self.split_idxs)):
            lp, mask = out.logprobs[i], out.mask(i)
            old_lp = torch.tensor(d.sampling_logprobs, dtype=torch.float32)
            rlp = torch.tensor(self.ref_lps[i], dtype=torch.float32)
            adv = torch.tensor(d.advantages, dtype=torch.float32)
            idx = torch.arange(len(lp))
            kl_beta = torch.where(idx < split_idx, self.beta_t1, self.beta_t2)
            kl = torch.exp(rlp - lp) - (rlp - lp) - 1.0
            w = torch.exp(lp - old_lp).clamp(0.8, 1.2).detach()
            terms.append(grad.masked_mean(-w * adv * lp + kl_beta * kl, mask))
        return torch.stack(terms).mean()

client = Grad()
math_check = validators.MathEquivalence()
ds = client.datasets.from_hf("hendrycks/competition_math", split="train", prompt="problem", answer="solution", limit=1280)
rows = list(ds.records())

total_steps = 80
with client.trainers.create(
    model="qwen/qwen3-8b", name="score-self-correct", adapter=adapters.LoRA(rank=32), total_steps=total_steps, max_cost_usd=12.0,
) as trainer:
    for step in range(1, total_steps + 1):
        chunk = rows[((step - 1) * 16) % len(rows) : ((step - 1) * 16) % len(rows) + 16]
        prompts = [r["messages"][:1] for r in chunk]
        with trainer.snapshot() as snap:
            t1_res = snap.sample(prompts, num_samples=4, max_tokens=512, temperature=1.0).result().results
            cont_reqs = [
                {"continue": {"tokens": list(p.prompt_tokens) + list(s.tokens), "messages": [RETRY_MSG]}}
                for p in t1_res for s in p.samples
            ]
            t2_res = snap.sample(cont_reqs, num_samples=1, max_tokens=512, temperature=1.0).result().results

        datums, split_idxs, t1_accs, t2_accs = [], [], [], []
        cursor = 0
        for p, row in zip(t1_res, chunk):
            r1s = [math_check(s.text, row["expected_output"]) for s in p.samples]
            t2_group = t2_res[cursor : cursor + 4]
            cursor += 4
            r2s = [math_check(q.samples[0].text, row["expected_output"]) for q in t2_group]
            t1_accs.extend(r1s); t2_accs.extend(r2s)
            advs = advantages.GroupMean()([r2 + 2.0 * (r2 - r1) for r1, r2 in zip(r1s, r2s)])
            for s1, q2, adv in zip(p.samples, t2_group, advs):
                s2 = q2.samples[0]
                p1_len, s1_len, p2_len = len(p.prompt_tokens), len(s1.tokens), len(q2.prompt_tokens)
                toks = list(q2.prompt_tokens) + list(s2.tokens)
                w = [0.0] * p1_len + [1.0] * s1_len + [0.0] * (p2_len - p1_len - s1_len) + [1.0] * len(s2.tokens)
                slp = [0.0] * p1_len + list(s1.logprobs) + [0.0] * (p2_len - p1_len - s1_len) + list(s2.logprobs)
                datums.append(Datum(tokens=toks, weights=w, sampling_logprobs=slp, advantages=[adv if wi else 0.0 for wi in w]))
                split_idxs.append(p1_len + s1_len)

        ref_lps = trainer.forward(datums, weights="initial", temperature=1.0).result().logprobs
        fb = trainer.forward_backward(datums, loss=SCoReLoss(ref_lps, split_idxs, beta_t1=0.20, beta_t2=0.01), temperature=1.0)
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"t1_acc": statistics.fmean(t1_accs), "t2_acc": statistics.fmean(t2_accs), "loss": fb_res.loss})
    artifact = trainer.export(name="score-self-correct").result().artifact`,
    cliQuickstart: `pip install 'grad-sdk[torch]'
grad login
python train.py
grad trainers watch score-self-correct`,
    dryRunOutput: `Trainer   score-self-correct · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   hendrycks/competition_math (1,280 problems) · 2-turn {'continue': ...}
Loss      SCoReLoss(beta_t1=0.20, beta_t2=0.01) + progress reward r2 + 2*(r2 - r1)
Budget    max_cost_usd=$12.00 · total_steps=80 · est. ~38 min (~$3.05)`,
    benchmarks: [
      {
        benchmark: "MATH intrinsic self-correction",
        paperReported:
          "+15.6% absolute self-correction gain on MATH without sandbagging",
        templateSetup: "qwen/qwen3-8b · beta_t1=0.20, beta_t2=0.01, alpha=2.0",
      },
    ],
    benchmarkCharts: [
      {
        metric: "MATH Turn-2 Accuracy (Intrinsic Self-Correction)",
        context: "Gemini 1.5 Flash (SCoRe vs. base model Turn-1)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Base Turn-1 Accuracy",
        baselineValue: 51.2,
        methodLabel: "SCoRe Turn-2 Accuracy",
        methodValue: 64.4,
        deltaLabel: "+13.2 pts",
      },
      {
        metric: "MATH Self-Correction Delta (Δ(t1, t2))",
        context: "Net wrong-to-right flips minus right-to-wrong regressions",
        unit: "%",
        maxValue: 25,
        baselineLabel: "Standard SFT self-correction",
        baselineValue: 0.4,
        methodLabel: "SCoRe (Stage 1 + 2)",
        methodValue: 4.4,
        deltaLabel: "+4.0 pts net",
      },
    ],
    bibtex: `@article{kumar2024score,
  title={Training Language Models to Self-Correct via Reinforcement Learning},
  author={Kumar, Aviral and others},
  journal={arXiv preprint arXiv:2409.12917},
  year={2024}
}`,
  },
  {
    slug: "absolute-zero",
    shortTitle: "Absolute Zero",
    title: "Absolute Zero: Reinforced Self-Play Reasoning with Zero Data (AZR)",
    authors: "Zhao et al. (Tsinghua / BIGAI)",
    year: 2025,
    arxivId: "2505.03335",
    arxivUrl: "https://arxiv.org/abs/2505.03335",
    category: "Agents & Tool Use",
    oneLiner:
      "Bootstrap coding and math reasoning from zero human data by having one policy play both Task Proposer and Solver against an isolated Python sandbox.",
    story:
      "Even 'zero-SFT' RL runs still depend on tens of thousands of curated human math or coding questions. Absolute Zero threw away the training dataset completely — letting a single model invent its own curriculum of verifiable Python programs and solve them to surpass models trained on curated human datasets.",
    insight:
      "Split one policy into a Proposer (invents deterministic Python puzzles, rewarded with learnability $$r_{\\text{propose}}(p) = 1 - |2p - 1|$$ peaking at $50\\%$ solver pass rate $p = 0.5$) and a Solver (predicts exact outputs, binary reward), then normalize advantages separately per role (TRR++).",
    whyGrad:
      "`grad.sandboxes` (`DockerProvider` locally or `RemoteSandboxProvider` on `grad-sandboxd`) executes every untrusted model-generated program inside a zero-network container, while one `Trainer.snapshot()` serves both Proposer and Solver and built-in `losses.CISPO()` updates both roles in one step.",
    whenToUse:
      "Use Absolute Zero's proposer-solver self-play when you have a deterministic execution sandbox (Python, Lean, SQL, compiler) and want to bootstrap reasoning data without curating human task sets. If you already own a clean verified task benchmark, direct RLVR (GRPO/DAPO) reaches target accuracy faster.",
    relatedPapers: [
      {
        slug: "spiral",
        note: "Also trains reasoning from zero human data, using zero-sum two-player games rather than proposer-solver code puzzles.",
      },
      {
        slug: "cispo",
        note: "Supplies the clipped-weight policy-gradient loss that keeps off-policy self-play updates stable.",
      },
      {
        slug: "grpo",
        note: "Requires a pre-existing human prompt dataset instead of generating its own curriculum online.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Isolated `grad.sandboxes` + one shared `Trainer.snapshot()` + built-in `losses.CISPO()` run zero-data self-play safely on 1× GPU.",
    },
    computeTier: "1× GPU · Sandbox + Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Verify proposed Python programs inside an isolated zero-network Sandbox",
        explanation:
          "Use DockerProvider (or RemoteSandboxProvider) with SandboxSpec(image='python:3.12-slim', network='none') and sb.exec(..., timeout_s=2.0) to check determinism safely. Running every proposed program inside a network-isolated container with a 2s timeout keeps untrusted self-generated code safe.",
        gradCall:
          "provider.create(SandboxSpec(image='python:3.12-slim', network='none', cpu=1.0, memory_mb=512))",
      },
      {
        title: "Roll out Proposer + G=8 Solver attempts from one Snapshot",
        explanation:
          "Reward each valid proposal with learnability $1 - |2p - 1|$ peaking at $50\\%$ solver pass rate and add mid-difficulty puzzles to `task_buffer`. Rewarding proposals with $1 - |2p - 1|$ keeps the task curriculum pinned at the solver's frontier difficulty.",
        gradCall:
          "snap.sample(solver_prompts, num_samples=8, max_tokens=512, temperature=1.0).result()",
      },
      {
        title: "Apply TRR++ per-role advantage normalization and step CISPO",
        explanation:
          "Normalize Proposer and Solver rewards independently with advantages.GroupStd(), combine Datums, and update with losses.CISPO(). Normalizing Proposer and Solver advantages separately prevents one role's reward scale from drowning out the other.",
        gradCall:
          "trainer.forward_backward(datums, loss=losses.CISPO(clip_low=0.2, clip_high=0.2), temperature=1.0)",
      },
    ],
    gotchas: [
      "Always set network='none' and short timeout_s=2.0 on SandboxSpec — untrusted model-generated code must never reach your host network or hang.",
      "Seed task_buffer with 4–8 minimal deterministic Python functions on step 0 so early proposals stay diverse.",
      "Deduplicate proposed tasks in `task_buffer` by canonical AST or input/output signature: without novelty filtering, the proposer quickly converges on trivial arithmetic templates that hit 50% solver pass rate artificially.",
    ],
    linesOfCode: 58,
    typicalBaselineLoc: "~2,600 LOC multi-role Ray + sandboxed code-RL stack",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB + Sandbox",
        duration: "~45 min",
        estCost: "~$3.60",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB + Sandbox",
        duration: "~20 min",
        estCost: "~$1.60",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "synthetic://azr-zero-data",
        label: "Zero Human Data (Self-Generated Python Buffer)",
        source: "Generated online by policy + sandbox",
        sourceUrl: "https://github.com/LeapLabTHU/Absolute-Zero-Reasoner",
        sourceLabel: "GitHub",
        examples: "0 static rows (infinite self-play)",
      },
    ],
    primitives: [
      { label: "Sandboxes & providers", href: "/docs/training/environments/" },
      { label: "Custom loops & CISPO", href: "/docs/training/custom-loops/" },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import random, re
from grad import Datum, DockerProvider, Grad, SandboxSpec, adapters, advantages, losses, optim

CODE_RE = re.compile(r"\`\`\`python\\n(.*?)\`\`\`", re.DOTALL)
task_buffer = [("def f(x): return sum(i * i for i in range(x))", "print(f(5))", "30")]
spec = SandboxSpec(image="python:3.12-slim", network="none", cpu=1.0, memory_mb=512)

def verify_program(provider: DockerProvider, text: str) -> tuple[str, str, str] | None:
    m = CODE_RE.search(text)
    if not m:
        return None
    snippet = m.group(1).strip()
    with provider.create(spec) as sb:
        r1 = sb.exec(["python3", "-c", snippet], timeout_s=2.0)
        r2 = sb.exec(["python3", "-c", snippet], timeout_s=2.0)
    if not (r1.ok and r2.ok and r1.stdout.strip() and r1.stdout == r2.stdout):
        return None
    return (snippet, "stdout", r1.stdout.strip())

client = Grad()
total_steps = 100
with (
    DockerProvider() as provider,
    client.trainers.create(model="qwen/qwen3-8b", name="azr-zero-data", adapter=adapters.LoRA(rank=32), total_steps=total_steps, max_cost_usd=15.0) as trainer,
):
    for step in range(1, total_steps + 1):
        seed_code, _, seed_out = random.choice(task_buffer)
        prop_prompts = [[{"role": "user", "content": f"Write a new deterministic Python puzzle in \`\`\`python...\`\`\` that prints one value. Example:\\n{seed_code} -> {seed_out}"}] for _ in range(8)]
        with trainer.snapshot() as snap:
            prop_res = snap.sample(prop_prompts, num_samples=1, max_tokens=384, temperature=1.0).result().results
            valid, prop_rewards, solver_prompts = [], [], []
            for p in prop_res:
                checked = verify_program(provider, p.samples[0].text)
                if checked is None:
                    prop_rewards.append(-1.0)
                else:
                    valid.append((p, checked))
                    prop_rewards.append(0.0)
                    solver_prompts.append([{"role": "user", "content": f"Predict exact stdout of:\\n\`\`\`python\\n{checked[0]}\\n\`\`\`"}])

            solver_datums = []
            if solver_prompts:
                sol_res = snap.sample(solver_prompts, num_samples=8, max_tokens=384, temperature=1.0).result().results
                for (p, (code, _, gold)), sp in zip(valid, sol_res):
                    passes = [1.0 if gold in s.text.strip() else 0.0 for s in sp.samples]
                    rate = sum(passes) / len(passes)
                    prop_rewards[prop_res.index(p)] = 0.0 if rate in (0.0, 1.0) else 1.0 - abs(2.0 * rate - 1.0)
                    if 0.0 < rate < 1.0:
                        task_buffer.append((code, "stdout", gold))
                    for s, a in zip(sp.samples, advantages.GroupStd()(passes)):
                        solver_datums.append(Datum.from_sample(sp, s, advantage=a))

        prop_datums = [Datum.from_sample(p, p.samples[0], advantage=a) for p, a in zip(prop_res, advantages.GroupStd()(prop_rewards))]
        fb = trainer.forward_backward(prop_datums + solver_datums, loss=losses.CISPO(clip_low=0.2, clip_high=0.2), temperature=1.0)
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"valid_props": float(len(valid)), "buffer": float(len(task_buffer)), "loss": fb_res.loss})
    artifact = trainer.export(name="azr-zero-data").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
# Requires local Docker daemon (or swap DockerProvider -> RemoteSandboxProvider)
python train.py
grad trainers watch azr-zero-data`,
    dryRunOutput: `Trainer   azr-zero-data · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Sandbox   DockerProvider (python:3.12-slim · network='none' · timeout=2.0s)
Loss      losses.CISPO(clip=0.2) + TRR++ per-role GroupStd normalization
Budget    max_cost_usd=$15.00 · total_steps=100 · est. ~45 min (~$3.60)`,
    benchmarks: [
      {
        benchmark: "Coding + Math Average (Zero Human Data)",
        paperReported:
          "50.4% avg on Qwen2.5-7B-Coder, surpassing RLVR models trained on 50k+ human tasks",
        templateSetup:
          "qwen/qwen3-8b · 8 proposals × 8 solver rollouts · isolated DockerProvider",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Coding + Math Average (Zero Human Data)",
        context: "Qwen2.5-7B-Coder (AZR vs. base checkpoint)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Qwen2.5-7B-Coder Base",
        baselineValue: 39.4,
        methodLabel: "Absolute Zero Reasoner (AZR)",
        methodValue: 50.4,
        deltaLabel: "+11.0 pts",
      },
      {
        metric: "Math Benchmark Average",
        context: "Qwen2.5-7B-Coder trained with 0 human math problems",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Qwen2.5-7B-Coder Base",
        baselineValue: 35.1,
        methodLabel: "AZR (Zero Human Data)",
        methodValue: 45.8,
        deltaLabel: "+10.7 pts",
      },
    ],
    bibtex: `@article{zhao2025absolutezero,
  title={Absolute Zero: Reinforced Self-Play Reasoning with Zero Data},
  author={Zhao, Andrew and others},
  journal={arXiv preprint arXiv:2505.03335},
  year={2025}
}`,
  },
  {
    slug: "archer",
    shortTitle: "ArCHer",
    title: "ArCHer: Hierarchical Multi-Turn RL for Language Agents",
    authors: "Zhou et al. (UC Berkeley)",
    year: 2024,
    arxivId: "2402.19446",
    arxivUrl: "https://arxiv.org/abs/2402.19446",
    category: "Agents & Tool Use",
    oneLiner:
      "Make multi-turn agent RL far more sample-efficient by separating utterance-level credit assignment from token-level policy updates across isolated sandbox episodes.",
    story:
      "Flat on-policy PPO throws away every expensive multi-turn episode after one update and struggles to assign credit across long container sessions. ArCHer separates timescales: estimate value and advantage at the utterance/turn level across a replay buffer, then broadcast turn-level advantages down to the token-level actor.",
    insight:
      "Run multi-turn coding/interactive episodes inside `SandboxEnvironment` (or `HarborEnvironment` / `HarnessEnvironment`), assign discounted per-turn utterance advantages $A_t = G_t - V(t)$ across each trajectory's `TokenSegment`s using a replay baseline, and update the actor with clipped CISPO while evaluating checkpoints remotely via `grad envs push` + `grad evals create --environment`.",
    whyGrad:
      "`SandboxEnvironment` and `HarborEnvironment` isolate every rollout inside Docker or remote `grad-sandboxd` containers, `traj.segments` exposes clean per-turn token segments for hierarchical turn-level advantage assignment, and `client.environments.push()` + `grad evals create --environment` verify the trained agent remotely.",
    whenToUse:
      "Use ArCHer's hierarchical turn-level updates when training multi-turn coding, bash, or browser agents whose episodes span 5 to 20 tool calls and flat trajectory-level RL suffers from high variance. For 1 to 2 turn tool calls, simpler masked GRPO (`search-r1`) is easier to tune.",
    relatedPapers: [
      {
        slug: "search-r1",
        note: "Trains multi-turn search agents with flat trajectory-level group advantages instead of turn-indexed baselines and replay.",
      },
      {
        slug: "vineppo",
        note: "Obtains step-level credit via Monte Carlo prefix branching rather than a turn-level value baseline over episodes.",
      },
      {
        slug: "score",
        note: "Focuses specifically on two-turn intrinsic self-correction without external sandbox observations.",
      },
    ],
    smoothness: {
      rating: "Custom head / loop",
      verdict:
        "Server-side custom $(Q, V)$ critic heads are Wave 2; today, `SandboxEnvironment` + `traj.segments` + a lightweight turn-level replay baseline run hierarchical multi-turn RL cleanly on 1× GPU with remote Harbor/sandbox evaluation.",
    },
    computeTier: "1× GPU · Sandbox + Trainer",
    oneClick: null,
    walkthrough: [
      {
        title:
          "Roll out multi-turn episodes in SandboxEnvironment (or HarborEnvironment)",
        explanation:
          "Use SandboxEnvironment with RemoteSandboxProvider (or DockerProvider) and built-in coding/bash tools so each episode runs in a clean isolated workspace. Isolating each coding episode inside `SandboxEnvironment` prevents file edits from leaking between concurrent rollouts.",
        gradCall:
          "SandboxEnvironment(image='python:3.12-slim', provider=RemoteSandboxProvider(), tools='coding', verify_cmd='pytest -q', ...)",
      },
      {
        title: "Assign hierarchical turn-level advantages across traj.segments",
        explanation:
          "Track a running turn-indexed value baseline over a replay deque, compute discounted turn returns G_t - V(t), and broadcast each turn's advantage onto its TokenSegment. Broadcasting discounted turn returns $G_t - V(t)$ onto each `TokenSegment` focuses updates on the turn that actually moved the episode forward.",
        gradCall:
          "Datum(tokens=seg.tokens, weights=seg.weights, sampling_logprobs=seg.sampling_logprobs, advantages=...)",
      },
      {
        title:
          "Push the environment bundle and run a remote sandbox evaluation",
        explanation:
          "Register the task bundle with client.environments.push() (or grad envs push) and benchmark base vs. trained adapter with grad evals create --environment and grad evals get --by-scorer. Pushing the environment bundle to `grad envs` lets you run reproducible remote held-out evaluations across checkpoints.",
        gradCall:
          "client.evals.create(name='archer-eval', models=['qwen/qwen3-4b', artifact], environment=env_ref)",
      },
    ],
    gotchas: [
      "Server-side dual (q, v) critic heads (specs.heads) are deferred to Wave 2; this script uses an online turn-level value baseline + replay buffer on traj.segments so it runs cleanly today on 1× GPU.",
      "Clamp turn-level advantages to [-5.0, 5.0] so early reward spikes in long multi-turn episodes never destabilize the actor.",
      "Separate sandbox setup failures (timeouts, container OOMs) from agent task failures in your scorer so infrastructure glitches never inject spurious `-1` turn advantages into the replay buffer.",
    ],
    linesOfCode: 53,
    typicalBaselineLoc: "~2,200 LOC custom hierarchical IQL + PPO trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (recommended · 20 GB)",
        compute: "1× H100 80 GB + Sandbox",
        duration: "~30 min",
        estCost: "~$2.40",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (36 GB)",
        compute: "1× H100 80 GB + Sandbox",
        duration: "~44 min",
        estCost: "~$3.60",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "harbor://coding-tasks",
        label: "Harbor / Sandbox Multi-Turn Tasks",
        source: "Local Harbor task dir or SandboxEnvironment",
        sourceUrl: "https://github.com/laude-institute/harbor",
        sourceLabel: "Harbor (GitHub)",
        examples: "Multi-turn container episodes (pytest verified)",
      },
    ],
    primitives: [
      {
        label: "SandboxEnvironment & HarborEnvironment",
        href: "/docs/training/environments/",
      },
      {
        label: "Remote environment evaluations",
        href: "/docs/training/evaluations/",
      },
      { label: "Custom loops", href: "/docs/training/custom-loops/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `from collections import defaultdict, deque
import statistics
import grad
from grad import ContextCompactor, Datum, DockerProvider, Grad, SandboxEnvironment, Task, adapters, losses, optim

tasks = [
    Task(id="bug-1", prompt="Fix /workspace/math_util.py so pytest passes."),
    Task(id="bug-2", prompt="Handle empty inputs in /workspace/parser.py so pytest passes."),
]

client = Grad()
turn_returns: dict[int, deque[float]] = defaultdict(lambda: deque(maxlen=256))
gamma, total_steps = 0.95, 40

with (
    DockerProvider() as provider,
    client.trainers.create(model="qwen/qwen3-4b", name="archer-agent-4b", adapter=adapters.LoRA(rank=32), total_steps=total_steps, max_cost_usd=10.0) as actor,
):
    env = SandboxEnvironment(
        image="python:3.12-slim",
        provider=provider,
        tools="coding",
        verify_cmd="pytest -q",
        tasks=tasks,
        max_turns=6,
        compaction=ContextCompactor(max_context_tokens=8192, compact_at=0.8, keep_recent_turns=4),
    )
    for step in range(1, total_steps + 1):
        groups = env.rollout_groups(actor, tasks=tasks, group_size=4, max_turns=6, max_tokens=512, temperature=1.0)
        datums = []
        for traj in [t for g in groups for t in g if not t.failed and t.segments]:
            terminal_r = float(traj.reward or 0.0)
            n_segs = len(traj.segments)
            for idx, seg in enumerate(traj.segments):
                ret_t = terminal_r * (gamma ** (n_segs - 1 - idx))
                baseline = statistics.fmean(turn_returns[idx]) if turn_returns[idx] else 0.0
                turn_returns[idx].append(ret_t)
                adv = max(-5.0, min(5.0, ret_t - baseline))
                datums.append(
                    Datum(
                        tokens=list(seg.tokens),
                        weights=list(seg.weights),
                        sampling_logprobs=list(seg.sampling_logprobs),
                        advantages=[adv if float(w) > 0 else 0.0 for w in seg.weights],
                    )
                )
        if not datums:
            continue
        fb = actor.forward_backward(datums, loss=losses.CISPO(clip_low=0.2, clip_high=0.2), temperature=1.0)
        opt = actor.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        actor.log_metrics(opt_res.step, {"reward": grad.mean_reward(groups), "loss": fb_res.loss})
    artifact = actor.export(name="archer-agent-4b").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
# Push a Harbor environment bundle and run a remote sandbox eval comparing base vs. trained adapter:
grad envs push ./coding-tasks --name coding-tasks
grad evals create --name archer-eval --environment coding-tasks@latest --models qwen/qwen3-4b,archer-agent-4b@latest --env-tools coding --wait
grad evals get archer-eval --by-scorer`,
    dryRunOutput: `Trainer   archer-agent-4b · qwen/qwen3-4b · LoRA r=32 (20 GB VRAM · 1× H100)
Sandbox   SandboxEnvironment(tools='coding', verify_cmd='pytest -q', max_turns=6)
Loss      losses.CISPO(clip=0.2) with hierarchical turn-level replay baselines
Budget    max_cost_usd=$10.00 · total_steps=40 · est. ~30 min (~$2.40)`,
    benchmarks: [
      {
        benchmark: "Multi-turn sample efficiency",
        paperReported:
          "~100× fewer environment steps than flat on-policy PPO on 20 Questions & WebShop",
        templateSetup:
          "qwen/qwen3-4b · SandboxEnvironment + turn-level replay baseline + remote Harbor eval",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Sample Efficiency vs. On-Policy PPO",
        context: "Multi-turn 20 Questions & WebShop environments",
        unit: "×",
        baselineLabel: "Flat On-Policy PPO",
        baselineValue: 1,
        methodLabel: "ArCHer (Hierarchical + Replay)",
        methodValue: 100,
        deltaLabel: "100× fewer steps",
      },
      {
        metric: "WebShop Success Score",
        context: "Multi-turn interactive shopping agent (ArCHer vs. PPO)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "PPO baseline",
        baselineValue: 32,
        methodLabel: "ArCHer",
        methodValue: 59,
        deltaLabel: "+27.0 pts",
      },
    ],
    bibtex: `@inproceedings{zhou2024archer,
  title={ArCHer: Training Language Model Agents via Hierarchical Multi-Turn RL},
  author={Zhou, Yifei and others},
  booktitle={ICML},
  year={2024}
}`,
  },
  {
    slug: "toolformer",
    shortTitle: "Toolformer",
    title: "Toolformer: Language Models Can Teach Themselves to Use Tools",
    authors: "Schick et al. (Meta AI)",
    year: 2023,
    arxivId: "2302.04761",
    arxivUrl: "https://arxiv.org/abs/2302.04761",
    category: "Agents & Tool Use",
    oneLiner:
      "Bootstrap API-calling skills from raw unlabeled text by executing model-proposed tool calls and keeping only calls that lower perplexity on future tokens.",
    story:
      "Hiring humans to annotate thousands of tool-use dialogues breaks every time an API changes. Toolformer showed an LLM can bootstrap its own tool dataset from plain Wikipedia text by keeping only those self-proposed API calls whose executed result genuinely reduces cross-entropy on the rest of the sentence.",
    insight:
      "Score continuation tokens under three prefixes — no call ($\\mathcal{L}_{\\text{none}}$), empty call ($\\mathcal{L}_{\\text{empty}}$), and executed call ($\\mathcal{L}_{\\text{result}}$) — keep only insertions that genuinely reduce future cross-entropy: $$\\min(\\mathcal{L}_{\\text{none}},\\, \\mathcal{L}_{\\text{empty}}) - \\mathcal{L}_{\\text{result}} > \\tau$$ and run SFT with tool-return tokens masked to weight `0.0`.",
    whyGrad:
      "`client.open_sampler()` (`SamplingClient`) handles both tool-proposal sampling and batched three-prefix `forward()` logprob scoring on the same base model, while `Trainer` + `losses.CrossEntropy()` trains on masked `Datum`s where externally returned tool results carry weight `0.0`.",
    whenToUse:
      "Use Toolformer's self-supervised NLL filtering when you want to bootstrap tool-calling SFT data from unlabeled domain documents without paying humans to write tool traces. If you already have live tool environments and an outcome verifier, multi-turn RL (`search-r1` or `archer`) gives stronger generalization.",
    relatedPapers: [
      {
        slug: "search-r1",
        note: "Optimizes multi-hop search tool calls end-to-end with RL instead of single-pass NLL filtering and SFT.",
      },
      {
        slug: "archer",
        note: "Extends tool-using agents to long multi-turn container episodes with turn-level credit assignment.",
      },
      {
        slug: "s1",
        note: "Curates a small high-signal SFT dataset for reasoning rather than self-filtering unlabeled passages for tool calls.",
      },
    ],
    smoothness: {
      rating: "Effortless",
      verdict:
        "`SamplingClient.sample()` + `SamplingClient.forward()` + masked `losses.CrossEntropy()` implement exact Toolformer self-filtering with zero custom loss math.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Propose and execute candidate tool calls with SamplingClient",
        explanation:
          "Open a SamplingClient on qwen/qwen3-8b, sample candidate calculator/API calls on raw passages, and execute them locally (or over MCP.stdio). Sampling candidate API calls directly from the base model keeps syntax natural to its pretraining distribution.",
        gradCall:
          "sampler.sample(proposal_prompts, num_samples=4, max_tokens=48, stop=[')']).result()",
      },
      {
        title:
          "Filter by exact future-token NLL reduction via sampler.forward()",
        explanation:
          "Score the continuation slice under no-call, empty-call, and executed-call prefixes; retain only insertions where $\\min(\\mathcal{L}_{\\text{none}},\\, \\mathcal{L}_{\\text{empty}}) - \\mathcal{L}_{\\text{result}} > 0.15$. Comparing executed-call NLL against $\\min(\\mathcal{L}_{\\text{none}}, \\mathcal{L}_{\\text{empty}})$ filters out calls whose return value adds no real information.",
        gradCall:
          "sampler.forward([d_none, d_empty, d_result]).result().logprobs",
      },
      {
        title: "Fine-tune with tool-result tokens masked to 0.0",
        explanation:
          "Train on the kept Datums with built-in losses.CrossEntropy() so the model learns when to invoke APIs without memorizing returned numbers. Masking tool-result tokens during SFT stops the model from memorizing API outputs instead of learning to invoke the API.",
        gradCall: "trainer.forward_backward(mb, loss=losses.CrossEntropy())",
      },
    ],
    gotchas: [
      "Always compare against min(L_none, L_empty) so superficial syntax changes without real tool information don't pass the filter.",
      "Mix ~50% plain unaugmented prose into SFT so the model doesn't over-trigger tools on simple text.",
      "Tune the NLL reduction threshold $\\tau$ per tool type: calculators produce huge NLL drops on exact numbers ($\\tau \\approx 0.2$), whereas search tools produce smaller, spread-out drops ($\\tau \\approx 0.08$).",
    ],
    linesOfCode: 51,
    typicalBaselineLoc:
      "~1,300 LOC custom multi-pass scoring & filtering pipeline",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~22 min",
        estCost: "~$1.75",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~11 min",
        estCost: "~$0.90",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "wikimedia/wikipedia",
        label: "Wikipedia Raw Text (subset)",
        source: "Hugging Face (public)",
        sourceUrl: "https://huggingface.co/datasets/wikimedia/wikipedia",
        sourceLabel: "Hugging Face",
        examples: "4,000 unlabeled passages",
      },
    ],
    primitives: [
      {
        label: "SamplingClient & forward()",
        href: "/docs/training/custom-loops/",
      },
      {
        label: "MCP tools & environments",
        href: "/docs/training/environments/",
      },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import ast, operator
from grad import Datum, Grad, adapters, losses, optim

OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}

def safe_calc(expr: str) -> str | None:
    try:
        node = ast.parse(expr, mode="eval").body
        if isinstance(node, ast.BinOp) and type(node.op) in OPS and isinstance(node.left, ast.Constant) and isinstance(node.right, ast.Constant):
            return f"{OPS[type(node.op)](float(node.left.value), float(node.right.value)):.4g}"
    except Exception:
        return None
    return None

def weighted_nll(lps: list[float]) -> float:
    ws = [max(0.0, 1.0 - 0.2 * t) for t in range(len(lps))]
    return -sum(w * float(lp) for w, lp in zip(ws, lps)) / max(sum(ws), 1e-6)

client = Grad()
passages = [
    ("Out of 1,400 participants, 400 passed, leaving ", "1400 - 400", " people who did not pass."),
    ("A factory ships 24 crates of 18 units each, totaling ", "24 * 18", " units per truck."),
]

kept: list[Datum] = []
with client.open_sampler(model="qwen/qwen3-8b", max_cost_usd=4.0) as sampler:
    for prefix, expr, cont in passages:
        res = safe_calc(expr)
        if res is None:
            continue
        renders = sampler.render([
            {"messages": [{"role": "user", "content": "Continue naturally."}, {"role": "assistant", "content": prefix + cont}]},
            {"messages": [{"role": "user", "content": "Continue naturally."}, {"role": "assistant", "content": f"{prefix}[Calc({expr})]{cont}"}]},
            {"messages": [{"role": "user", "content": "Continue naturally."}, {"role": "assistant", "content": f"{prefix}[Calc({expr}) -> {res}]{cont}"}]},
        ]).result().data
        lps = sampler.forward(renders).result().logprobs
        tail = 12
        l0, le, lr = weighted_nll(lps[0][-tail:]), weighted_nll(lps[1][-tail:]), weighted_nll(lps[2][-tail:])
        if min(l0, le) - lr > 0.15:
            rd = renders[2]
            kept.append(Datum(tokens=list(rd.tokens), weights=list(rd.weights)))

with client.trainers.create(
    model="qwen/qwen3-8b", name="toolformer-8b", adapter=adapters.LoRA(rank=32), total_steps=max(1, len(kept)), max_cost_usd=6.0,
) as trainer:
    for step in range(1, max(1, len(kept)) + 1):
        fb = trainer.forward_backward(kept, loss=losses.CrossEntropy())
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="sft"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"nll": fb_res.loss, "kept": float(len(kept))})
    artifact = trainer.export(name="toolformer-8b").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch toolformer-8b`,
    dryRunOutput: `Sampler   open_sampler(model='qwen/qwen3-8b') · 3-prefix perplexity filter (tau=0.15)
Trainer   toolformer-8b · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Loss      losses.CrossEntropy() on self-filtered tool-augmented passages
Budget    max_cost_usd=$10.00 combined · est. ~22 min (~$1.75)`,
    benchmarks: [
      {
        benchmark: "Zero-shot arithmetic & QA",
        paperReported:
          "6.7B Toolformer beats 175B GPT-3 on ASDiv, SVAMP, and WebQS via self-learned APIs",
        templateSetup:
          "Wikipedia passages · qwen/qwen3-8b · SamplingClient filter tau=0.15",
      },
    ],
    benchmarkCharts: [
      {
        metric: "ASDiv Arithmetic Accuracy (Zero-Shot)",
        context: "GPT-J 6.7B Toolformer vs. base GPT-J 6.7B",
        unit: "%",
        maxValue: 100,
        baselineLabel: "GPT-J 6.7B (no tools)",
        baselineValue: 7.5,
        methodLabel: "Toolformer 6.7B (Calculator)",
        methodValue: 40.4,
        deltaLabel: "+32.9 pts",
      },
      {
        metric: "WebQS QA Accuracy (Zero-Shot)",
        context: "GPT-J 6.7B Toolformer vs. base GPT-J 6.7B",
        unit: "%",
        maxValue: 100,
        baselineLabel: "GPT-J 6.7B (no tools)",
        baselineValue: 18.5,
        methodLabel: "Toolformer 6.7B (Wiki Search)",
        methodValue: 26.3,
        deltaLabel: "+7.8 pts",
      },
    ],
    bibtex: `@inproceedings{schick2023toolformer,
  title={Toolformer: Language Models Can Teach Themselves to Use Tools},
  author={Schick, Timo and others},
  booktitle={NeurIPS},
  year={2023}
}`,
  },
  {
    slug: "spiral",
    shortTitle: "SPIRAL",
    title: "SPIRAL: Self-Play on Zero-Sum Games Incentivizes Reasoning",
    authors: "Liu et al. (Sea AI Lab)",
    year: 2025,
    arxivId: "2506.24119",
    arxivUrl: "https://arxiv.org/abs/2506.24119",
    category: "Agents & Tool Use",
    oneLiner:
      "Train multi-turn strategic reasoning with zero external labels by pitting a model against itself in zero-sum games (Kuhn Poker, Tic-Tac-Toe) using Role-Conditioned Advantage Estimation.",
    story:
      "Supervised math datasets eventually saturate and teach narrow pattern matching. SPIRAL showed that playing zero-sum multi-turn games against yourself — where every win by Player 0 is a loss by Player 1 — creates an automatically escalating opponent curriculum that transfers surprisingly strongly to general math and logic benchmarks.",
    insight:
      "Run self-play episodes where the live snapshot plays Player 0 against itself (or a frozen historical opponent policy via `SamplingClient.policy()`), track separate EMA baselines $b_0$ and $b_1$ per seat (Role-Conditioned Advantage Estimation, RAE: $A_p = r_p - b_p$) so first-mover advantage doesn't skew gradients, and update the shared policy with trust-region regularized DRO.",
    whyGrad:
      "One `trainer.snapshot()` plays both seats (or pairs with `SamplingClient.policy()` for a historical opponent pool), opponent moves stay masked out of `Datum.from_sample()`, and built-in `losses.DRO(beta=0.05)` adds smooth quadratic trust-region regularization to stop cyclic self-play forgetting.",
    whenToUse:
      "Use SPIRAL's zero-sum game self-play when you want to test whether multi-turn strategic reasoning transfers to general math and logic without human training data. For production math or coding benchmarks where verified prompts already exist, direct RLVR (GRPO/DAPO) is far more sample-efficient.",
    relatedPapers: [
      {
        slug: "absolute-zero",
        note: "Also trains reasoning with zero human data, using proposer-solver Python execution puzzles instead of zero-sum games.",
      },
      {
        slug: "spin",
        note: "Applies iterative self-play against an SFT gold distribution rather than symmetric two-player zero-sum games.",
      },
      {
        slug: "grpo",
        note: "Standard single-agent verifiable RL baseline that requires an external dataset of prompts.",
      },
    ],
    smoothness: {
      rating: "Clean",
      verdict:
        "Self-play multi-agent episodes need zero external coordinator — one `Trainer` snapshot + EMA per-seat RAE baselines + built-in `losses.DRO(beta=0.05)` run on 1× GPU.",
    },
    computeTier: "1× GPU · Interactive Trainer",
    oneClick: null,
    walkthrough: [
      {
        title: "Play zero-sum episodes from one pinned Snapshot",
        explanation:
          "Sample Player 0 and Player 1 moves via trainer.snapshot() (or mix in an older checkpoint via SamplingClient.policy()) and grade terminal zero-sum payoffs (+1 / -1). Running both players on one pinned snapshot makes self-play episodes fast and memory-light.",
        gradCall:
          "with trainer.snapshot() as snap: p0, p1, r0, r1 = play_kuhn_poker(snap, seed=...)",
      },
      {
        title: "Compute Role-Conditioned Advantages (RAE) per seat",
        explanation:
          "Maintain separate exponential moving baselines seat_baseline[0] and seat_baseline[1] so first-mover bias cancels cleanly. Maintaining separate moving baselines per seat removes structural first-mover bias from advantage estimates.",
        gradCall:
          "Datum.from_sample(p0_prompt, p0_sample, advantage=r0 - seat_baseline[0])",
      },
      {
        title: "Update both seats with built-in losses.DRO(beta=0.05)",
        explanation:
          "Direct Reward Optimization adds quadratic $(\\log \\pi_\\theta - \\log \\pi_{\\text{old}})^2$ regularization to stabilize self-play against policy cycling. Quadratic log-ratio regularization via `losses.DRO(beta=0.05)` dampens policy oscillations during self-play.",
        gradCall:
          "trainer.forward_backward(datums, loss=losses.DRO(beta=0.05), temperature=1.0)",
      },
    ],
    gotchas: [
      "Keep a small pool (~20%) of older checkpoints sampled via client.open_sampler(checkpoint=...).policy() as opponents to prevent cyclic rock-paper-scissors forgetting.",
      "Assign an immediate -1.0 penalty and terminate the episode on illegal moves so the model learns legal game syntax within the first 10 steps.",
      "Monitor win rates against a fixed frozen reference bot every 20 steps: pure self-play reward always averages to zero, so without an external benchmark opponent you cannot tell whether both seats are improving or cycling.",
    ],
    linesOfCode: 50,
    typicalBaselineLoc: "~1,700 LOC multi-agent game coordinator + RL trainer",
    mode: "Custom loop",
    entrypoint: "train.py",
    models: [
      {
        id: "qwen/qwen3-8b",
        label: "qwen/qwen3-8b (recommended · 36 GB)",
        compute: "1× H100 80 GB",
        duration: "~36 min",
        estCost: "~$2.85",
        singleGpu: true,
      },
      {
        id: "qwen/qwen3-4b",
        label: "qwen/qwen3-4b (fast smoke run · 20 GB)",
        compute: "1× H100 80 GB",
        duration: "~16 min",
        estCost: "~$1.30",
        singleGpu: true,
      },
    ],
    datasets: [
      {
        id: "synthetic://spiral-zero-sum",
        label: "Zero-Sum Game Suite (Kuhn Poker / Tic-Tac-Toe)",
        source: "Deterministic Python game simulators",
        sourceUrl: "https://github.com/spiral-rl/spiral",
        sourceLabel: "GitHub",
        examples: "Unlimited self-play episodes",
      },
    ],
    primitives: [
      { label: "Snapshots & losses.DRO", href: "/docs/training/custom-loops/" },
      {
        label: "Multi-turn Environments",
        href: "/docs/training/environments/",
      },
      { label: "Observability", href: "/docs/training/observability/" },
    ],
    codeLabel: "train.py",
    codeLanguage: "python",
    code: `import random
from grad import Datum, Grad, Snapshot, adapters, losses, optim

CARDS = ("J", "Q", "K")

def play_kuhn_hand(snap: Snapshot, seed: int):
    rng = random.Random(seed)
    c0, c1 = rng.sample(CARDS, 2)
    p0_in = [{"role": "user", "content": f"Kuhn Poker (Seat 0). Your card: {c0}. Reply with CHECK or BET."}]
    r0_res = snap.sample(p0_in, num_samples=1, max_tokens=16, temperature=1.0, seed=seed).result().results[0]
    a0 = "BET" if "BET" in r0_res.samples[0].text.upper() else "CHECK"

    p1_in = [{"role": "user", "content": f"Kuhn Poker (Seat 1). Your card: {c1}. Seat 0 played {a0}. Reply with {'CALL or FOLD' if a0 == 'BET' else 'CHECK or BET'}."}]
    r1_res = snap.sample(p1_in, num_samples=1, max_tokens=16, temperature=1.0, seed=seed + 1).result().results[0]
    t1 = r1_res.samples[0].text.upper()

    if a0 == "BET":
        if "FOLD" in t1:
            payoff = 1.0
        else:
            payoff = 2.0 if CARDS.index(c0) > CARDS.index(c1) else -2.0
    else:
        payoff = 1.0 if CARDS.index(c0) > CARDS.index(c1) else -1.0
    return r0_res, r1_res, payoff, -payoff

client = Grad()
seat_baseline = {0: 0.0, 1: 0.0}  # Role-Conditioned Advantage Estimation (RAE)
total_steps = 120

with client.trainers.create(
    model="qwen/qwen3-8b", name="spiral-selfplay", adapter=adapters.LoRA(rank=32), total_steps=total_steps, max_cost_usd=12.0,
) as trainer:
    for step in range(1, total_steps + 1):
        with trainer.snapshot() as snap:
            hands = [play_kuhn_hand(snap, seed=step * 32 + i) for i in range(16)]

        r0s, r1s = [h[2] for h in hands], [h[3] for h in hands]
        seat_baseline[0] = 0.9 * seat_baseline[0] + 0.1 * (sum(r0s) / len(r0s))
        seat_baseline[1] = 0.9 * seat_baseline[1] + 0.1 * (sum(r1s) / len(r1s))

        datums = []
        for p0_res, p1_res, r0, r1 in hands:
            datums.append(Datum.from_sample(p0_res, p0_res.samples[0], advantage=r0 - seat_baseline[0]))
            datums.append(Datum.from_sample(p1_res, p1_res.samples[0], advantage=r1 - seat_baseline[1]))

        fb = trainer.forward_backward(datums, loss=losses.DRO(beta=0.05), temperature=1.0)
        opt = trainer.optim_step(optim.AdamW(lr="auto", objective="rl"))
        fb_res, opt_res = fb.result(), opt.result()
        trainer.log_metrics(opt_res.step, {"b0": seat_baseline[0], "b1": seat_baseline[1], "dro_loss": fb_res.loss})
    artifact = trainer.export(name="spiral-selfplay").result().artifact`,
    cliQuickstart: `pip install grad-sdk
grad login
python train.py
grad trainers watch spiral-selfplay`,
    dryRunOutput: `Trainer   spiral-selfplay · qwen/qwen3-8b · LoRA r=32 (36 GB VRAM · 1× H100)
Dataset   Zero-sum Kuhn Poker self-play (16 hands/step · RAE per-seat baselines)
Loss      losses.DRO(beta=0.05) · smooth quadratic trust-region regularization
Budget    max_cost_usd=$12.00 · total_steps=120 · est. ~36 min (~$2.85)`,
    benchmarks: [
      {
        benchmark: "Zero-shot transfer to MATH / GPQA",
        paperReported:
          "+8.6% math & +8.4% general reasoning gain purely from zero-sum game self-play",
        templateSetup:
          "qwen/qwen3-8b · zero-sum self-play · RAE baselines · losses.DRO(beta=0.05)",
      },
    ],
    benchmarkCharts: [
      {
        metric: "Zero-Shot Math Transfer Average",
        context: "Qwen3-4B-Base (SPIRAL self-play vs. base checkpoint)",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Qwen3-4B Base",
        baselineValue: 41.2,
        methodLabel: "SPIRAL (Game Self-Play)",
        methodValue: 49.8,
        deltaLabel: "+8.6 pts",
      },
      {
        metric: "General Reasoning Transfer (GPQA / MMLU-Pro)",
        context: "Qwen3-4B-Base trained only on zero-sum games",
        unit: "%",
        maxValue: 100,
        baselineLabel: "Qwen3-4B Base",
        baselineValue: 38.5,
        methodLabel: "SPIRAL (Game Self-Play)",
        methodValue: 46.9,
        deltaLabel: "+8.4 pts",
      },
    ],
    bibtex: `@article{liu2025spiral,
  title={SPIRAL: Self-Play on Zero-Sum Games Incentivizes Reasoning via Multi-Agent Multi-Turn Reinforcement Learning},
  author={Liu, Bo and others},
  journal={arXiv preprint arXiv:2506.24119},
  year={2025}
}`,
  },
];

import type { GoodForGlyphName } from "./components/design/GoodForGlyphs";

/**
 * The model pages' content. Prices and limits mirror the control catalog
 * (packages/control/src/catalog/models); the page refreshes them from the
 * live API after it loads, so a repriced model is right without a deploy.
 * Every other figure needs a primary source, noted beside it.
 */

export type ModelSnippet = {
  label: string;
  language: "default" | "bash";
  code: string;
};

/**
 * The sidebar's size meter. A model's level comes from the GPU memory it
 * needs to serve at the precision it is served in, not its parameter count.
 */
export const SIZE_SCALE = [
  { level: 1, label: "Small", meaning: "Runs on a laptop" },
  { level: 2, label: "Medium", meaning: "Runs on one GPU" },
  { level: 3, label: "Large", meaning: "Needs several GPUs" },
  { level: 4, label: "Very large", meaning: "Needs a whole 8-GPU server" },
] as const;

export type SizeLevel = (typeof SIZE_SCALE)[number]["level"];

export type ModelSpec = { label: string; value: string };

export type ModelVitals = {
  input: string;
  cachedInput: string;
  output: string;
  context: string;
  /** "—" where a value doesn't apply; the live refresh keeps it. */
  maxOutput: string;
};

/** Another model served from the same page, shown as a tab beside the
 *  page's own model. */
export type ModelVariant = {
  label: string;
  id: string;
  name?: string;
  requiresApproval?: boolean;
  oneLiner?: string;
  overview?: string[];
  /** The variant's own model card, in place of the parent's. */
  link?: { href: string; label: string };
  vitals: ModelVitals;
};

export type ModelPageData = {
  slug: string;
  /** The API model id. */
  id: string;
  name: string;
  maker: string;
  /** The tile colour in the site menu. */
  menuColor: string;
  icon?: string;
  /** A finished square icon, shown in place of the generated tile. */
  thumbnail?: string;
  /** One of our own models: the art carries the Gradiated mark. */
  gradiated?: boolean;
  oneLiner: string;
  size?: SizeLevel;
  specs: ModelSpec[];
  /** Paragraphs may carry [text](url) links. */
  overview: string[];
  link?: { href: string; label: string };
  /** False for models the Playground can't run: it only runs chat models. */
  inPlayground?: boolean;
  /** The page's own tab label, when it has variants. */
  tabLabel?: string;
  variants?: ModelVariant[];
  goodFor: { title: string; body: string; glyph: GoodForGlyphName }[];
  /** Short notes drawn from our Library post, mostly in its own words. Each
   *  links to the part of the post it comes from. Bodies may carry
   *  [text](url) links. */
  notes?: { title: string; body: string; href: string }[];
  /** How we serve the model. Absent for models we don't run ourselves.
   *  Notes are paragraphs from our Library post, copied as written. */
  hardware?: { summary: string; setup: ModelSpec[]; notes?: string[] };
  /** The license summary from our Library post, copied as written. */
  license?: string[];
  vitals: ModelVitals;
  gettingStarted: {
    lede: string;
    snippets: ModelSnippet[];
    docsHref: string;
    docsLabel: string;
  };
};

const chatSnippets = (id: string): ModelSnippet[] => [
  {
    label: "Python",
    language: "default",
    code: `from openai import OpenAI
import os

client = OpenAI(
    base_url="https://api.gradiated.com",
    api_key=os.environ["GRADIATED_API_KEY"],
)

response = client.chat.completions.create(
    model="${id}",
    messages=[{"role": "user", "content": "Summarize this document."}],
    reasoning_effort="high",
)`,
  },
  {
    label: "cURL",
    language: "bash",
    code: `curl https://api.gradiated.com/v1/chat/completions \\
  -H "Authorization: Bearer $GRADIATED_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${id}",
    "messages": [{"role": "user", "content": "Summarize this document."}],
    "reasoning_effort": "high"
  }'`,
  },
];

export const models: ModelPageData[] = [
  {
    // Sources: Moonshot's announcement and model card, the Library post on Kimi
    // K3.1 Pro, the catalog and product/inference/runtimes/kimi-k31.
    slug: "kimi-k3-1-pro",
    id: "moonshotai/kimi-k3.1-pro",
    name: "Kimi K3.1 Pro",
    maker: "Moonshot AI",
    menuColor: "#f2a679",
    icon: "/assets/models/kimi.svg",
    oneLiner:
      "The most capable open-weight model to date, built for long-running agents",
    size: 4,
    specs: [
      { label: "Produced by", value: "Moonshot AI, Beijing" },
      { label: "Released", value: "October 2026" },
      { label: "Architecture", value: "Mixture of Experts" },
      { label: "Total parameters", value: "2.8T" },
      { label: "Active parameters", value: "104B" },
    ],
    overview: [
      "Ranked by general intelligence, the latest Kimi model is now the most capable open-weight model by a large margin.",
      "Kimi K3.1 Pro is a general purpose model that was trained to excel at agentic work, coding, financial and legal research, and 3D (including CAD) creations. This version of Kimi uses a more efficient attention mechanism, improving its ability to excel at long, multi-step tasks.",
    ],
    link: {
      href: "https://huggingface.co/moonshotai/Kimi-K3.1-Pro",
      label: "Read the model card",
    },
    tabLabel: "K3.1 Pro",
    variants: [
      {
        label: "Cyber",
        id: "kimi-k3.1-pro-cyber",
        requiresApproval: true,
        overview: [
          "Kimi K3.1 Pro Cyber is an abliterated version of Kimi K3.1 Pro, made by [Yeta Labs](https://huggingface.co/yetalabs/Kimi-K3.1-Pro-abliterated).",
          "Abliteration is a small, targeted edit to the model's weights that removes its tendency to refuse a task. Its reasoning and tool use are retained. The edit changes what the model will answer, not what it knows.",
        ],
        link: {
          href: "https://huggingface.co/yetalabs/Kimi-K3.1-Pro-abliterated",
          label: "Read the model card",
        },
        vitals: {
          input: "$1.00",
          cachedInput: "$0.10",
          output: "$5.00",
          context: "1M",
          maxOutput: "131K",
        },
      },
    ],
    goodFor: [
      {
        title: "Coding agents",
        body: "On the agentic workflows we've tested, we find Kimi K3.1 Pro is somewhere around Sonnet's level of competence.",
        glyph: "terminal",
      },
      {
        title: "3D and CAD",
        body: "Kimi K3.1 Pro designs 3D models by writing code for Blender and CAD software. Moonshot built it for precise, measured designs like mechanical parts, buildings and furniture.",
        glyph: "automation",
      },
      {
        title: "Financial work",
        body: "Kimi K3.1 Pro was built to take financial work from start to finish: it builds financial models, does investment research and manages business operations.",
        glyph: "scoring",
      },
    ],
    notes: [
      {
        title: "Three months after Kimi K3",
        body: "Kimi K3 was released in July 2026, and only 3 months later Kimi K3.1 surpasses its capabilities substantially. Moonshot suggests there will be more Kimi K3.1 models to follow, calling it the first in a new series.",
        href: "/library/kimi-k-3-point-1-pro/#kimi-in-context",
      },
      {
        title: "Built on Kimi K3",
        body: "It's noteworthy that it isn't built from a new base model, and instead uses Kimi K3 as its base model. Moonshot mentions they managed to do large-scale joint reinforcement learning (RL) across hundreds of domains but provide few other details on how this was achieved.",
        href: "/library/kimi-k-3-point-1-pro/#technically-of-note",
      },
      {
        title: "Sparse attention for long tasks",
        body: "One change Moonshot does name is an adjustment to the model's attention architecture. Of the model's 93 layers, 24 of them changed from full attention layers to [DeepSeek's Sparse Attention](https://arxiv.org/abs/2512.02556). This enables more efficient work with long contexts and is especially helpful for long-running agent work where context builds up quickly.",
        href: "/library/kimi-k-3-point-1-pro/#technically-of-note",
      },
      {
        title: "Benchmarks in context",
        body: 'Its strongest public benchmark is [Terminal-Bench](https://www.tbench.ai/), but researchers at [R40](https://r40.org/) ran it on Kimi K3.1 Pro themselves and found that in 23% of its attempts, its reasoning cites "instructions" that are not in the task but that the hidden tests check. In our own experiments, it definitely falls short of the performance promises made by the benchmarks in Moonshot\'s announcement. It does feel like this Kimi model is more "benchmaxxed" than other models.',
        href: "/library/kimi-k-3-point-1-pro/#kimi-in-action",
      },
      {
        title: "Deliberately impaired cybersecurity",
        body: "Moonshot expressed a deliberate interest in not advancing the frontier of cyber capabilities. As it noticed the model's capabilities improving, it catalogued the cyber-related data in its training environments and did a targeted removal. Even so, Kimi K3.1 Pro's cyber capabilities are still a large leap forward from Kimi K3.",
        href: "/library/kimi-k-3-point-1-pro/#technically-of-note",
      },
      {
        title: "A look at cost",
        body: "We asked Kimi to make a landing page for a new SaaS product. This cost $0.254 and used 524 kJ, roughly the same amount of energy it takes to boil a 1.5L kettle. Next to Kimi K3, Sonnet and Opus on the same task, Kimi K3.1 Pro comes out on top for a balance of cost, quality, and speed.",
        href: "/library/kimi-k-3-point-1-pro/#a-practical-frame",
      },
    ],
    hardware: {
      summary: "Gradiated serves Kimi K3.1 Pro on NVIDIA 8xB300 servers.",
      setup: [
        { label: "Inference engine", value: "SGLang" },
        { label: "Per replica", value: "8 × B300" },
        { label: "Parallelism", value: "TP8, for low latency" },
        { label: "Quantization", value: "Experts in MXFP4, attention in BF16" },
      ],
      notes: [
        "Open-source inference engines [vLLM](https://recipes.vllm.ai/moonshotai/Kimi-K3.1-Pro) and [SGLang](https://lmsysorg.mintlify.app/cookbook/autoregressive/Moonshotai/Kimi-K3.1-Pro) both support the model, and have a recipe for serving it.",
        "The hardware you choose needs a minimum 1.56 TB of GPU memory to store the model weights and around 20% more to serve it (1.87 TB). Given it has 4-bit weights you'd also want to use something with FP4 hardware.",
      ],
    },
    license: [
      "Kimi K3.1 Pro is free to use commercially. Selling it as a service past $20M in yearly revenue requires a separate agreement with Moonshot.",
      'Products with over 100M monthly users or $20M in monthly revenue must display "Kimi K3.1-Pro" in their interface.',
    ],
    vitals: {
      input: "$1.60",
      cachedInput: "$0.16",
      output: "$8.00",
      context: "1M",
      maxOutput: "131K",
    },
    gettingStarted: {
      lede: "Kimi thinks at max effort by default. Set reasoning_effort to low or high for faster, cheaper answers.",
      snippets: chatSnippets("moonshotai/kimi-k3.1-pro"),
      docsHref: "/docs/quickstart/",
      docsLabel: "Read the quickstart",
    },
  },
  {
    // Sources: the gradiated/linden-1 model card, the catalog and
    // product/inference/runtimes/linden.
    slug: "linden-1",
    id: "gradiated/linden-1",
    name: "Linden-1",
    maker: "Gradiated",
    gradiated: true,
    thumbnail: "/brand/home/icon-linden-1.webp",
    inPlayground: false,
    menuColor: "#9fd8b4",
    oneLiner: "Our first model, a fast and reliable decision maker",
    size: 2,
    specs: [
      { label: "Produced by", value: "Gradiated" },
      { label: "Released", value: "November 2026" },
      { label: "Architecture", value: "Dense" },
      { label: "Parameters", value: "31B" },
      { label: "Fine-tuned from", value: "KnowLine-31B, by PelaAI" },
      { label: "Base model", value: "Gemma 4 31B, by Google" },
    ],
    overview: [
      "An open-weight decision model for tasks like ticket triage. It returns choices, probabilities, or scores from text or structured data.",
      "Linden-1 is a fine-tune of [KnowLine-31B](https://huggingface.co/PelaAI/KnowLine-31B-Gen1), PelaAI's open decision model built on Google's [Gemma 4 31B](https://huggingface.co/google/gemma-4-31B-it), trained on 1.5 million rows of openly licensed public data in about 100 GPU-hours. Built for cheap, fast decisions.",
    ],
    link: {
      href: "https://huggingface.co/gradiated/linden-1",
      label: "Read the model card",
    },
    goodFor: [
      {
        title: "Support triage",
        body: "Linden-1 sorts tickets into categories and rates how urgent they are, with a probability for each answer, so the unsure ones can go to a person.",
        glyph: "routing",
      },
      {
        title: "Moderation",
        body: "Linden-1 answers yes/no questions about a short message in about 53 ms on one NVIDIA B300, fast enough to check content as it arrives.",
        glyph: "guardrails",
      },
      {
        title: "Tool routing",
        body: "Linden-1 decides whether a request needs a tool, and which one, in about a tenth of a second, so an agent can route work before calling a larger model.",
        glyph: "scoring",
      },
    ],
    hardware: {
      summary: "Gradiated serves Linden-1 on a single NVIDIA B300.",
      setup: [
        { label: "Inference engine", value: "SGLang" },
        { label: "Per replica", value: "1 × B300" },
        { label: "Quantization", value: "FP8, matching BF16 accuracy" },
      ],
    },
    vitals: {
      input: "$0.02",
      cachedInput: "$0.02",
      output: "—",
      context: "32K",
      maxOutput: "—",
    },
    gettingStarted: {
      lede: "Linden-1 doesn't write text. Send a state and named questions, and each answer comes back with a probability for every option.",
      snippets: [
        {
          label: "Python",
          language: "default",
          code: `import os
from typesafe_sdk import Choice, TypeSafeClient

with TypeSafeClient(
    base_url="https://api.gradiated.com",
    api_key=os.environ["GRADIATED_API_KEY"],
    model="gradiated/linden-1",
) as client:
    response = client.system_one(
        state={"ticket": "I was charged twice. Please fix this today."},
        questions={
            "category": Choice(
                instructions="Choose the department for this ticket.",
                criteria={
                    "billing": "Charges or payments",
                    "technical": "Something is broken",
                    "other": "Anything else",
                },
            ),
        },
    )

print(response.choices["category"].probabilities)`,
        },
        {
          label: "cURL",
          language: "bash",
          code: `curl https://api.gradiated.com/v1/systemone \\
  -H "Authorization: Bearer $GRADIATED_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gradiated/linden-1",
    "state": {"ticket": "I was charged twice. Please fix this today."},
    "questions": {
      "category": {
        "type": "choice",
        "instructions": "Choose the department for this ticket.",
        "criteria": {
          "billing": "Charges or payments",
          "technical": "Something is broken",
          "other": "Anything else"
        }
      }
    }
  }'`,
        },
      ],
      docsHref: "/docs/systemone-sdk/",
      docsLabel: "Read the SystemOne SDK guide",
    },
  },
  {
    // Sources: DeepSeek's model card and V4.1 Flash announcement, the catalog
    // and product/inference/runtimes/deepseek-sglang. OpenRouter usage read
    // November 2026.
    slug: "deepseek-v4-1-flash",
    id: "deepseek/deepseek-v4.1-flash-1017",
    name: "DeepSeek V4.1 Flash 1017",
    maker: "DeepSeek",
    menuColor: "#f4ce56",
    icon: "/assets/models/deepseek-color.svg",
    oneLiner:
      "The most widely adopted open-weight model, built for fast agent loops",
    size: 3,
    specs: [
      { label: "Produced by", value: "DeepSeek, Hangzhou" },
      { label: "Released", value: "October 2026" },
      { label: "Architecture", value: "Mixture of Experts" },
      { label: "Total parameters", value: "552B" },
      { label: "Active parameters", value: "16B" },
    ],
    overview: [
      "DeepSeek V4.1 Flash 1017 is the October 2026 update to DeepSeek V4.1 Flash, the fast, low-cost tier of DeepSeek's V4.1 family. DeepSeek says the update improves reasoning, coding and agent work, and finishes tasks faster with shorter answers.",
      "As of November 2026, DeepSeek V4.1 Flash 1017 is the most used model on OpenRouter, at about 90 trillion tokens a week.",
    ],
    link: {
      href: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017",
      label: "Read the model card",
    },
    goodFor: [
      {
        title: "Everyday coding agents",
        body: "DeepSeek V4.1 Flash 1017 is cheap and quick enough to be the default model in a coding agent, handling routine edits, tests and refactors all day.",
        glyph: "terminal",
      },
      {
        title: "Long documents and codebases",
        body: "DeepSeek V4.1 Flash 1017 reads up to a million tokens at once: a whole codebase, a set of documents or a long agent history in one request.",
        glyph: "context",
      },
      {
        title: "High-volume text work",
        body: "DeepSeek V4.1 Flash 1017 suits jobs that run millions of times, like summarising, extracting and classifying text, where the cost of each request adds up.",
        glyph: "throughput",
      },
    ],
    hardware: {
      summary: "Gradiated serves DeepSeek V4.1 Flash 1017 on NVIDIA B300s.",
      setup: [
        { label: "Inference engine", value: "SGLang" },
        { label: "Per replica", value: "4 × B300" },
        { label: "Parallelism", value: "TP4, for low latency" },
        { label: "Quantization", value: "Experts in MXFP4, attention in FP8" },
        { label: "Speculative decoding", value: "DSpark, for faster output" },
      ],
    },
    vitals: {
      input: "$0.30",
      cachedInput: "$0.007",
      output: "$1.20",
      context: "1M",
      maxOutput: "131K",
    },
    gettingStarted: {
      lede: "DeepSeek V4.1 Flash 1017 reasons at high effort by default. Set reasoning_effort to none or low for faster, cheaper answers, or xhigh or max for harder problems.",
      snippets: chatSnippets("deepseek/deepseek-v4.1-flash-1017"),
      docsHref: "/docs/quickstart/",
      docsLabel: "Read the quickstart",
    },
  },
  {
    // Sources: Z.AI's model card and GLM-5 technical report (parameters),
    // Artificial Analysis (November 2026) and the catalog. Served through
    // OpenRouter, so no hardware section.
    slug: "glm-5-3",
    id: "z-ai/glm-5.3",
    name: "GLM-5.3",
    maker: "Z.AI",
    menuColor: "#b8b2f5",
    icon: "/assets/models/zhipu-color.svg",
    oneLiner: "Z.AI's top model for coding agents and security research",
    size: 4,
    specs: [
      { label: "Produced by", value: "Z.AI, Beijing" },
      { label: "Released", value: "August 2026" },
      { label: "Architecture", value: "Mixture of Experts" },
      { label: "Total parameters", value: "744B" },
      { label: "Active parameters", value: "40B" },
    ],
    overview: [
      "Z.AI trained GLM-5.3 to write and fix code over long, multi-step tasks, and to find software vulnerabilities. GLM-5.3 reads text only, unlike its multimodal sibling [GLM-5.3 Flash](/models/glm-5-3-flash/).",
      "As of November 2026, Artificial Analysis ranks GLM-5.3 fourth for intelligence among open-weight models of its size, but the most expensive to run per task. GLM-5.3 Flash scores close behind for about a ninth of the cost.",
    ],
    link: {
      href: "https://huggingface.co/zai-org/GLM-5.3",
      label: "Read the model card",
    },
    goodFor: [
      {
        title: "Long coding jobs",
        body: "Give GLM-5.3 large, multi-step coding work, like a refactor across a codebase or a long debugging session, where getting it right matters more than speed.",
        glyph: "terminal",
      },
      {
        title: "Security research",
        body: "GLM-5.3 reviews code for vulnerabilities and helps analyse how they could be exploited, work that many models are trained to avoid.",
        glyph: "guardrails",
      },
      {
        title: "Tool-heavy workflows",
        body: "GLM-5.3 runs multi-step workflows across tools, like updating records, filing tickets and checking the results, over many turns.",
        glyph: "automation",
      },
    ],
    vitals: {
      input: "$1.40",
      cachedInput: "$0.26",
      output: "$4.40",
      context: "1M",
      maxOutput: "131K",
    },
    gettingStarted: {
      lede: "GLM-5.3 thinks at max effort by default. Set reasoning_effort to low or high for faster, cheaper answers.",
      snippets: chatSnippets("z-ai/glm-5.3"),
      docsHref: "/docs/quickstart/",
      docsLabel: "Read the quickstart",
    },
  },
  {
    // Sources: Z.AI's model card and docs, dealignai's model card, the catalog
    // and product/inference/runtimes/glm-sglang.
    slug: "glm-5-3-flash",
    id: "z-ai/glm-5.3-flash",
    name: "GLM-5.3 Flash",
    maker: "Z.AI",
    menuColor: "#8ed3f2",
    icon: "/assets/models/zhipu-color.svg",
    oneLiner: "Z.AI's fast, low-cost model for coding and agents",
    size: 3,
    specs: [
      { label: "Produced by", value: "Z.AI, Beijing" },
      { label: "Released", value: "August 2026" },
      { label: "Architecture", value: "Mixture of Experts" },
      { label: "Total parameters", value: "320B" },
      { label: "Active parameters", value: "18B" },
    ],
    overview: [
      "GLM-5.3 Flash is the fast, low-cost model in Z.AI's GLM-5.3 family, built on a newly trained base. GLM-5.3 Flash is also the first natively multimodal GLM-5 model: it reads text, images, video and files. Gradiated serves it with text input only.",
      "Z.AI says GLM-5.3 Flash outperforms GLM-5.2 at one-tenth of the price.",
    ],
    link: {
      href: "https://huggingface.co/zai-org/GLM-5.3-Flash",
      label: "Read the model card",
    },
    tabLabel: "Flash",
    variants: [
      {
        label: "Cyber",
        id: "glm-5.3-flash-cyber",
        name: "GLM-5.3 Flash Cyber",
        requiresApproval: true,
        overview: [
          "GLM-5.3 Flash Cyber is an abliterated version of GLM-5.3 Flash, made by [dealignai](https://huggingface.co/dealignai/GLM-5.3-Flash-UNCENSORED-NVFP4).",
          "Abliteration is a small, targeted edit to the model's weights that removes its tendency to refuse a task. The edit changes what the model will answer, not what it knows.",
        ],
        link: {
          href: "https://huggingface.co/dealignai/GLM-5.3-Flash-UNCENSORED-NVFP4",
          label: "Read the model card",
        },
        vitals: {
          input: "$0.15",
          cachedInput: "$0.015",
          output: "$0.45",
          context: "1M",
          maxOutput: "131K",
        },
      },
    ],
    goodFor: [
      {
        title: "Everyday coding agents",
        body: "GLM-5.3 Flash handles most of what GLM-5.3 can, for a fraction of the price, which makes it a sensible default for a coding agent.",
        glyph: "terminal",
      },
      {
        title: "Images, video and documents",
        body: "GLM-5.3 Flash reads images, video and files directly, for visual coding, computer use and document processing.",
        glyph: "context",
      },
      {
        title: "Computer use",
        body: "GLM-5.3 Flash reads screenshots and decides where to click and what to type, for agents that operate apps and websites.",
        glyph: "agents",
      },
    ],
    hardware: {
      summary: "Gradiated serves GLM-5.3 Flash on NVIDIA B300s.",
      setup: [
        { label: "Inference engine", value: "SGLang" },
        { label: "Per replica", value: "2 × B300" },
        { label: "Parallelism", value: "TP2, for low latency" },
        { label: "Quantization", value: "Experts in NVFP4, attention in BF16" },
      ],
    },
    vitals: {
      input: "$0.15",
      cachedInput: "$0.03",
      output: "$0.50",
      context: "1M",
      maxOutput: "131K",
    },
    gettingStarted: {
      lede: "GLM-5.3 Flash thinks at max effort by default. Set reasoning_effort to low or high for faster, cheaper answers.",
      snippets: chatSnippets("z-ai/glm-5.3-flash"),
      docsHref: "/docs/quickstart/",
      docsLabel: "Read the quickstart",
    },
  },
];

export const modelBySlug = (slug: string): ModelPageData | undefined =>
  models.find((model) => model.slug === slug);

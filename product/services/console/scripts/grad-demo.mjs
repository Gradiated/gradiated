#!/usr/bin/env node
// A dummy grad CLI for the console demo. Nothing is trained or uploaded: each
// command plays out in the terminal and changes the demo state the browser
// reads (scripts/demo-server.mjs).
import { execFile } from "node:child_process";
import readline from "node:readline";

const STATE = "http://127.0.0.1:3999";
const CONSOLE = "http://localhost:3100";

const rgb = (r, g, b) => (text) => `\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;
const accent = rgb(224, 164, 92);
const good = rgb(143, 181, 163);
const muted = rgb(146, 151, 143);
const bold = (text) => `\x1b[1m${text}\x1b[0m`;
const signal = rgb(47, 214, 85);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const out = (line = "") => process.stdout.write(`${line}\n`);

const getState = async () => {
  try {
    return await (await fetch(`${STATE}/state`)).json();
  } catch {
    out(
      `${accent("!")} The demo isn't running. Start it with ${bold("pnpm demo")}.`,
    );
    process.exit(1);
  }
};

const setState = (patch) =>
  fetch(`${STATE}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const spinner = (text) => {
  let frame = 0;
  const timer = setInterval(() => {
    process.stdout.write(`\r${accent(SPIN[frame++ % SPIN.length])} ${text}`);
  }, 80);

  return (done) => {
    clearInterval(timer);
    process.stdout.write(`\r\x1b[2K${good("✓")} ${done}\n`);
  };
};

const bar = (fraction, width = 24) => {
  const filled = Math.round(fraction * width);
  return `${"█".repeat(filled)}${muted("░".repeat(width - filled))}`;
};

const flag = (args, name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};

const requireLogin = async () => {
  const state = await getState();

  if (!state.cliSignedIn) {
    out(
      `${accent("!")} You're not signed in. Run ${bold("grad login")} first.`,
    );
    process.exit(1);
  }

  return state;
};

/* -- commands --------------------------------------------------------------- */

const WORDMARK = [
  "   __ _ _ __ __ _  __| |",
  "  / _` | '__/ _` |/ _` |",
  " | (_| | | | (_| | (_| |",
  "  \\__, |_|  \\__,_|\\__,_|",
  "  |___/",
];

const welcome = async () => {
  out();
  for (const line of WORDMARK) {
    out(accent(line));
    await sleep(70);
  }
  out(`  ${muted("post-training, from your terminal · v0.2.0")}`);
  out();
  await sleep(300);
  out(`You're about to train a small model to talk like Yoda.`);
  out();
  const steps = [
    ["grad login", "connect this terminal to your account"],
    ["grad datasets import", "bring in some Yoda sentences"],
    ["grad train --plan", "see what it will cost"],
    ["grad train", "fine-tune and watch the loss fall"],
    ["grad deploy", "put it behind an API"],
  ];
  for (const [command, what] of steps) {
    out(`  ${accent("›")} ${bold(command.padEnd(22))}${muted(what)}`);
    await sleep(120);
  }
  out();
  out(`Start with ${bold("grad login")}. Your browser follows along.`);
};

/* As the real grad login on Gradiated Cloud: a device code, its page opened
   in the browser, then a wait for the approval. */
const login = async () => {
  const code = "WDJB-MJHT";
  const page = `${CONSOLE}/oauth/device`;
  const direct = `${page}?user_code=${code}`;

  out(`Sign in to Gradiated using a browser on any device:`);
  out(`  Direct link: ${direct}`);
  out(`  URL:         ${page}`);
  out(`  Code:        ${bold(code)}`);
  execFile("open", [direct]);

  const done = spinner("Waiting for you to approve in the browser");
  for (;;) {
    const state = await getState();
    if (state.cliSignedIn) {
      done(
        `Signed in as ${bold("alex@acme.com")} ${muted(`(${state.organizationName ?? "Acme"} · Default)`)}`,
      );
      return;
    }
    await sleep(700);
  }
};

const importDataset = async () => {
  await requireLogin();
  out(
    `Importing ${bold("dvgodoy/yoda_sentences")} into dataset ${bold("yoda_sentences")}`,
  );

  const total = 720;
  for (let rows = 0; rows <= total; rows += 60) {
    process.stdout.write(
      `\r  ${bar(rows / total)} ${muted(`${rows}/${total} records`)}`,
    );
    await sleep(140);
  }
  process.stdout.write("\r\x1b[2K");
  await setState({ dataset: true });
  out(
    `${good("✓")} Dataset ${bold("yoda_sentences")}: imported 720 records ${muted("(version 1)")}`,
  );
};

const plan = async () => {
  const state = await requireLogin();

  if (!state.dataset) {
    out(
      `${accent("!")} No dataset called yoda_sentences yet. Import it first.`,
    );
    process.exit(1);
  }

  const done = spinner("Planning the run");
  await sleep(1100);
  done("Plan ready");
  out();
  const rows = [
    ["model", "qwen/qwen3-0.6b"],
    ["recipe", "sft · 3 epochs · batch 8 · 270 steps"],
    ["tokens", "~0.3M"],
    ["gpu", "1 × L40S · about 6 minutes"],
    ["cost", `${good("$0.01")} ${muted("(covered by your free credit)")}`],
  ];
  for (const [key, value] of rows) out(`  ${muted(key.padEnd(8))} ${value}`);
  out();
  out(muted("  Start it by running the same command without --plan."));
};

const train = async (args) => {
  if (args.includes("--plan")) return plan();

  const state = await requireLogin();
  if (!state.dataset) {
    out(
      `${accent("!")} No dataset called yoda_sentences yet. Import it first.`,
    );
    process.exit(1);
  }

  const name = flag(args, "--name", "yoda");
  out(`${bold(`run_${name}`)} ${muted("· queued")}`);
  await setState({ run: "running", deployed: false });

  const loading = spinner("Loading qwen/qwen3-0.6b onto a GPU");
  await sleep(2500);
  loading("Model loaded");

  const steps = 270;
  for (let step = 0; step <= steps; step += 6) {
    const loss = (
      2.9 * Math.exp(-step / 70) +
      0.34 +
      Math.random() * 0.04
    ).toFixed(2);
    process.stdout.write(
      `\r  ${signal("●")} step ${String(step).padStart(3)}/${steps}  loss ${accent(loss)}  ${bar(step / steps)}`,
    );
    await sleep(220);
  }
  process.stdout.write("\n");

  await setState({ run: "completed" });
  out(`${good("✓")} Trained in 6m 12s ${muted("· final loss 0.38")}`);
  out(`${good("✓")} Exported artifact ${bold(`${name}@2026-12-09-1`)}`);
  out();
  out(`Next: ${bold(`grad deploy ${name}@latest`)}, or download the weights.`);
};

const deploy = async (args) => {
  const state = await requireLogin();
  const target = args[0] ?? "yoda@latest";

  if (state.run !== "completed") {
    out(
      `${accent("!")} Nothing to deploy yet. Train ${target.split("@")[0]} first.`,
    );
    process.exit(1);
  }

  const capacity = spinner("Finding serving capacity");
  await sleep(1800);
  capacity("Capacity reserved");
  const load = spinner("Loading and testing yoda@2026-12-09-1");
  await sleep(2200);
  load("Health checks passed");
  await setState({ deployed: true });
  out(`${good("✓")} ${bold("yoda")} serves yoda@2026-12-09-1 in production`);
  out();
  out(`Talk to it: ${bold("grad chat yoda")}`);
};

const download = async () => {
  const state = await requireLogin();

  if (state.run !== "completed") {
    out(`${accent("!")} Nothing to download yet. Train yoda first.`);
    process.exit(1);
  }

  out(`Downloading ${bold("yoda@2026-12-09-1")} to ./yoda`);
  for (let mb = 0; mb <= 48; mb += 4) {
    process.stdout.write(`\r  ${bar(mb / 48)} ${muted(`${mb}/48 MB`)}`);
    await sleep(120);
  }
  process.stdout.write("\n");
  out(`${good("✓")} adapter_model.safetensors, adapter_config.json`);
};

const yodaify = (text) => {
  const words = text
    .trim()
    .replace(/[.?!]+$/, "")
    .split(/\s+/);
  if (words.length < 3) return `${text.trim()}, hmm. Yes.`;
  const cut = Math.min(2, words.length - 1);
  const front = words.slice(cut).join(" ");
  const back = words.slice(0, cut).join(" ").toLowerCase();
  return `${front[0].toUpperCase()}${front.slice(1)}, ${back}. Hmm.`;
};

const chat = async (args) => {
  const state = await requireLogin();
  const model = args[0] ?? "yoda";

  if (!state.deployed) {
    out(
      `${accent("!")} ${model} isn't deployed. Run ${bold(`grad deploy ${model}@latest`)}.`,
    );
    process.exit(1);
  }

  out(muted("┌─────────────────────────────────────────────────────┐"));
  out(
    `${muted("│")} ${bold(model)} ${muted("· yoda@2026-12-09-1 · qwen3-0.6b + lora")}        ${muted("│")}`,
  );
  out(
    `${muted("│")} ${muted("Say something. Ctrl-C to leave.")}                     ${muted("│")}`,
  );
  out(muted("└─────────────────────────────────────────────────────┘"));

  const prompt = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const ask = () =>
    prompt.question(`${accent("you  ›")} `, async (text) => {
      if (!text.trim()) return ask();
      const reply = yodaify(text);
      process.stdout.write(`${good("yoda ›")} `);
      for (const word of reply.split(" ")) {
        process.stdout.write(`${word} `);
        await sleep(60);
      }
      out(muted(`\n       ${reply.split(" ").length} tokens · 41 ms`));
      ask();
    });
  ask();
};

const hello = async () => {
  out();
  out(`  ${accent("■")} ${bold("Gradiated quickstart")}`);
  out(
    `  ${muted("This terminal is set up for the demo. The guide in your browser")}`,
  );
  out(`  ${muted("ticks off each step as you run it.")}`);
  out();
  out(`  Paste the first command to install grad:`);
  out(`  ${accent("›")} ${bold("brew install gradiated/tap/grad")}`);
  out();
};

const install = async (args) => {
  if (args.join(" ") !== "gradiated/tap/grad") {
    out(`${accent("!")} The demo only installs ${bold("gradiated/tap/grad")}.`);
    process.exit(1);
  }

  out(`${accent("==>")} ${bold("Tapping gradiated/tap")}`);
  await sleep(500);
  const fetching = spinner("Fetching grad 0.2.0");
  await sleep(1400);
  fetching(`Fetched grad 0.2.0 ${muted("(12.4 MB)")}`);
  const pouring = spinner("Pouring grad-0.2.0.arm64_sequoia.bottle.tar.gz");
  await sleep(1100);
  pouring(`Installed ${bold("grad")} ${muted("→ /opt/homebrew/bin/grad")}`);
  await setState({ installed: true });
  out();
  out(`Next, connect it to your account: ${bold("grad login")}`);
};

const reset = async () => {
  await fetch(`${STATE}/reset`, { method: "POST" });
  out(
    `${good("✓")} Demo reset. Open ${bold(`${CONSOLE}/login`)} to start again.`,
  );
};

const [command, ...args] = process.argv.slice(2);

const COMMANDS = {
  undefined: welcome,
  hello,
  install: () => install(args),
  login,
  datasets: () => (args[0] === "import" ? importDataset() : welcome()),
  train: () => train(args),
  deploy: () => deploy(args),
  artifacts: () => (args[0] === "download" ? download() : welcome()),
  chat: () => chat(args),
  demo: () => (args[0] === "reset" ? reset() : welcome()),
};

await (COMMANDS[command] ?? welcome)();

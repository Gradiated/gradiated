// pnpm demo: the console on dummy data at http://localhost:3100.
import { spawn } from "node:child_process";

const children = [
  spawn("node", ["scripts/demo-server.mjs"], { stdio: "inherit" }),
  spawn(
    "pnpm",
    ["exec", "vite", "--config", "vite.demo.config.ts", "--host", "127.0.0.1"],
    { stdio: "inherit" },
  ),
];

const stop = () => {
  children.forEach((child) => child.kill());
  process.exit(0);
};

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
children.forEach((child) => child.on("exit", stop));

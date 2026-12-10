// Holds the console demo's dummy state. The browser (src/demo) and the
// dummy grad CLI (scripts/grad-demo.mjs) both read and change it.
import { execFile } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 3999;
const CLI = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "grad-demo.mjs",
);

/* A new Terminal window where grad, and brew for the install step, run the
   dummy CLI. */
const openTerminal = () => {
  const node = process.execPath;
  const shell = [
    `grad() { '${node}' '${CLI}' "$@"; }`,
    `brew() { '${node}' '${CLI}' install "$@"; }`,
    "clear",
    `'${node}' '${CLI}' hello`,
  ].join("; ");
  const script = `tell application "Terminal"
  activate
  do script "${shell.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"
end tell`;

  execFile("osascript", ["-e", script], (error) => {
    if (error) console.error(`couldn't open Terminal: ${error.message}`);
  });
};

const initial = () => ({
  epoch: Date.now(),
  signedIn: false,
  onboarded: false,
  organizationName: null,
  organizationSlug: null,
  installed: false,
  cliSignedIn: false,
  dataset: false,
  run: "none",
  deployed: false,
});

let state = initial();

const CALLBACK = (denied) => `<!doctype html>
<html><head><meta charset="utf-8"><title>grad CLI</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@700&family=Barlow:wght@400;600&display=swap" rel="stylesheet">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#09090b;font-family:Barlow,system-ui,sans-serif}
  p.caps{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#52525b;margin:0}
  h1{font-family:"Instrument Sans",system-ui,sans-serif;font-size:44px;letter-spacing:-.04em;margin:16px 0 8px}
  p.lede{font-size:20px;color:#52525b;margin:0}
  main{text-align:center}
</style></head>
<body><main><p class="caps">grad CLI</p>
<h1>${denied ? "Sign-in cancelled." : "You&rsquo;re signed in."}</h1>
<p class="lede">${denied ? "Nothing was connected. Run grad login to try again." : "Head back to your terminal."}</p>
</main></body></html>`;

/* Only the demo console may use this from a browser: another page open
   while the demo runs mustn't reset it or open Terminal windows. The dummy
   CLI sends no Origin at all. */
const CONSOLE_ORIGINS = new Set([
  "http://localhost:3100",
  "http://127.0.0.1:3100",
]);
const allowed = (request) =>
  !request.headers.origin || CONSOLE_ORIGINS.has(request.headers.origin);

const send = (response, status, body, type = "application/json") => {
  const origin = response.req.headers.origin;
  response.writeHead(status, {
    "content-type": type,
    ...(origin && CONSOLE_ORIGINS.has(origin)
      ? { "access-control-allow-origin": origin, vary: "origin" }
      : {}),
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  response.end(type === "application/json" ? JSON.stringify(body) : body);
};

/* The body as an object, or null when it isn't one. */
const readBody = (request) =>
  new Promise((resolve) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      try {
        const parsed = body ? JSON.parse(body) : {};
        resolve(parsed && typeof parsed === "object" ? parsed : null);
      } catch {
        resolve(null);
      }
    });
    request.on("error", () => resolve(null));
  });

http
  .createServer(async (request, response) => {
    const url = new URL(request.url, `http://127.0.0.1:${PORT}`);

    if (request.method === "OPTIONS") return send(response, 204, "");
    if (request.method === "POST" && !allowed(request))
      return send(response, 403, { error: "forbidden_origin" });

    if (url.pathname === "/state" && request.method === "GET")
      return send(response, 200, state);

    if (url.pathname === "/state" && request.method === "POST") {
      const patch = await readBody(request);
      if (!patch) return send(response, 400, { error: "invalid_json" });
      state = { ...state, ...patch };
      return send(response, 200, state);
    }

    if (url.pathname === "/reset" && request.method === "POST") {
      state = initial();
      return send(response, 200, state);
    }

    if (url.pathname === "/terminal" && request.method === "POST") {
      openTerminal();
      return send(response, 200, { opened: true });
    }

    if (url.pathname === "/callback")
      return send(
        response,
        200,
        CALLBACK(url.searchParams.has("denied")),
        "text/html",
      );

    send(response, 404, { error: "not_found" });
  })
  .listen(PORT, "127.0.0.1", () =>
    console.log(`demo state on http://127.0.0.1:${PORT}`),
  );

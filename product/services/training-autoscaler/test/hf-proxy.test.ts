import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";

import { createHfProxyHandler } from "../src/hf-proxy.js";

let activeServer: ReturnType<typeof createServer> | undefined;

afterEach(async () => {
  if (activeServer) {
    await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
    activeServer = undefined;
  }
});

const startProxy = async (options: {
  hfToken: () => Promise<string | undefined>;
  fetchImpl: typeof fetch;
}): Promise<string> => {
  const handler = createHfProxyHandler(options);
  activeServer = createServer(async (req, res) => {
    await handler(req, res, "/hf");
  });
  await new Promise<void>((resolve) =>
    activeServer!.listen(0, "127.0.0.1", resolve),
  );
  const { port } = activeServer.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
};

test("injects HF_TOKEN server-side, passes CDN redirects through, and rewrites Hub redirects", async () => {
  const seen: { url: string; auth: string | null; method: string }[] = [];
  const baseUrl = await startProxy({
    hfToken: async () => "hf_test_secret_token",
    fetchImpl: async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seen.push({
        url,
        auth: headers.get("authorization"),
        method: init?.method ?? "GET",
      });
      if (url.endsWith("/resolve/main/model.safetensors")) {
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://cas-bridge.xethub.hf.co/signed-blob?sig=abc",
          },
        });
      }
      if (url.endsWith("/old-repo")) {
        return new Response(null, {
          status: 307,
          headers: {
            location: "https://huggingface.co/new-repo",
          },
        });
      }
      return new Response(JSON.stringify({ id: "gradiated/linden-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  // 1. Metadata call gets authenticated server-side without client holding HF_TOKEN
  const meta = await fetch(`${baseUrl}/hf/api/models/gradiated/linden-1`, {
    headers: { authorization: "Bearer attacker-token" },
  });
  expect(meta.status).toBe(200);
  expect(await meta.json()).toEqual({ id: "gradiated/linden-1" });
  expect(seen[0]?.auth).toBe("Bearer hf_test_secret_token");

  // 2. External CDN redirect passes straight through (no weight bytes through EKS)
  const cdn = await fetch(
    `${baseUrl}/hf/Qwen/Qwen3.5-0.8B/resolve/main/model.safetensors`,
    {
      redirect: "manual",
    },
  );
  expect(cdn.status).toBe(302);
  expect(cdn.headers.get("location")).toBe(
    "https://cas-bridge.xethub.hf.co/signed-blob?sig=abc",
  );

  // 3. Same-origin Hub redirect stays routed through /hf
  const hubRedir = await fetch(`${baseUrl}/hf/old-repo`, {
    redirect: "manual",
  });
  expect(hubRedir.status).toBe(307);
  expect(hubRedir.headers.get("location")).toBe(`${baseUrl}/hf/new-repo`);

  // 4. Write methods are rejected (read-only proxy)
  const post = await fetch(`${baseUrl}/hf/api/repos/create`, {
    method: "POST",
  });
  expect(post.status).toBe(405);

  // 5. Cross-origin protocol-relative path is rejected
  const ssrf = await fetch(`${baseUrl}/hf//evil.example/steal`);
  expect(ssrf.status).toBe(400);
});

test("preserves Content-Length on HEAD responses for non-LFS files", async () => {
  const baseUrl = await startProxy({
    hfToken: async () => "hf_test_secret_token",
    fetchImpl: async () =>
      new Response(null, {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": "1234",
          "x-xet-refresh-route":
            "https://huggingface.co/api/models/gradiated/linden-1/xet-read-token/main",
        },
      }),
  });

  const head = await fetch(
    `${baseUrl}/hf/Qwen/Qwen3.5-0.8B/resolve/main/config.json`,
    { method: "HEAD" },
  );
  expect(head.status).toBe(200);
  expect(head.headers.get("content-length")).toBe("1234");
  expect(head.headers.get("x-xet-refresh-route")).toBe(
    `${baseUrl}/hf/api/models/gradiated/linden-1/xet-read-token/main`,
  );
});

import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const HF_UPSTREAM = "https://huggingface.co";
const ALLOWED_METHODS = new Set(["GET", "HEAD"]);
const HEADER_TIMEOUT_MS = 30_000;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
]);

/**
 * Read-only reverse proxy for Hugging Face Hub metadata & Xet read-token
 * endpoints (`GET`/`HEAD` only).
 *
 * Keeps HF_TOKEN strictly inside the EKS training-autoscaler pod: training VMs
 * point `HF_ENDPOINT` at `<autoscaler>/hf` with no HF credential on the VM or
 * inside the trainer container. Redirects to external CDN / Xet CAS URLs pass
 * through unchanged so multi-GB model weights download directly from HF's CDN
 * to the H200 VM at full speed.
 */
export const createHfProxyHandler = (options: {
  hfToken: () => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  upstreamBase?: string;
}) => {
  const fetchFn = options.fetchImpl ?? fetch;
  const upstreamBase = (options.upstreamBase ?? HF_UPSTREAM).replace(/\/$/, "");
  const upstreamOrigin = new URL(upstreamBase).origin;

  return async (
    req: IncomingMessage,
    res: ServerResponse,
    prefix: string,
  ): Promise<void> => {
    const method = (req.method ?? "GET").toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    const rawUrl = req.url ?? prefix;
    const stripped = rawUrl.slice(prefix.length) || "/";
    const upstreamPath = stripped.startsWith("/") ? stripped : `/${stripped}`;
    let targetUrl: URL;
    try {
      targetUrl = new URL(upstreamPath, `${upstreamBase}/`);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_path" }));
      return;
    }
    if (targetUrl.origin !== upstreamOrigin) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_path" }));
      return;
    }

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (
        HOP_BY_HOP.has(lower) ||
        lower === "authorization" ||
        lower === "content-length" ||
        lower === "accept-encoding"
      ) {
        continue;
      }
      if (typeof value === "string") {
        headers.set(key, value);
      } else if (Array.isArray(value)) {
        headers.set(key, value.join(", "));
      }
    }
    // Request uncompressed metadata from HF so Content-Length and body always
    // match without undici decompression ambiguity (e.g. zstd).
    headers.set("accept-encoding", "identity");

    const token = await options.hfToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const controller = new AbortController();
    const headerTimer = setTimeout(() => controller.abort(), HEADER_TIMEOUT_MS);
    const onClientClose = () => controller.abort();
    res.once("close", onClientClose);

    let upstream: Response;
    try {
      upstream = await fetchFn(targetUrl.toString(), {
        method,
        headers,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      clearTimeout(headerTimer);
      res.off("close", onClientClose);
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "upstream_unavailable" }));
      }
      return;
    }
    clearTimeout(headerTimer);

    const requestHost = req.headers.host;
    const proxyOrigin = requestHost ? `http://${requestHost}` : "";
    const rewriteOriginUrl = (raw: string): string => {
      try {
        const resolved = new URL(raw, targetUrl);
        if (resolved.origin === upstreamOrigin) {
          return `${proxyOrigin}${prefix}${resolved.pathname}${resolved.search}${resolved.hash}`;
        }
      } catch {
        // Leave malformed URL unchanged.
      }
      return raw;
    };

    const decodedGet =
      method !== "HEAD" && Boolean(upstream.headers.get("content-encoding"));

    const outHeaders: Record<string, string> = {};
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (HOP_BY_HOP.has(lower)) return;
      if (
        decodedGet &&
        (lower === "content-encoding" || lower === "content-length")
      ) {
        return;
      }
      if (lower === "location" || lower === "x-xet-refresh-route") {
        outHeaders[key] = rewriteOriginUrl(value);
        return;
      }
      if (lower === "link" && proxyOrigin) {
        outHeaders[key] = value.replaceAll(
          `${upstreamOrigin}/`,
          `${proxyOrigin}${prefix}/`,
        );
        return;
      }
      outHeaders[key] = value;
    });

    res.writeHead(upstream.status, outHeaders);
    if (method === "HEAD" || !upstream.body) {
      res.off("close", onClientClose);
      res.end();
      return;
    }
    try {
      await pipeline(
        Readable.fromWeb(
          upstream.body as Parameters<typeof Readable.fromWeb>[0],
        ),
        res,
      );
    } catch {
      if (!res.destroyed) {
        res.destroy();
      }
    } finally {
      res.off("close", onClientClose);
    }
  };
};

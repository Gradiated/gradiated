import { readFile, stat } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface AdminServerOptions {
  clientDir: string;
  apiUrl: string;
  consoleUrl: string;
}

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS: Record<string, string> = {
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

const serializeRuntimeConfig = (apiUrl: string, consoleUrl: string): string => {
  const payload = JSON.stringify({ apiUrl, consoleUrl })
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");

  return `window.__ADMIN_CONFIG__=${payload};\n`;
};

const injectRuntimeConfigScript = (html: string): string => {
  const tag = '<script src="/runtime-config.js"></script>';

  return html.includes("</head>")
    ? html.replace("</head>", `    ${tag}\n  </head>`)
    : `${tag}\n${html}`;
};

const writeResponse = (
  response: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: Buffer | string,
  method: string | undefined,
): void => {
  const buffer = typeof body === "string" ? Buffer.from(body, "utf8") : body;

  response.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    "Content-Length": String(buffer.byteLength),
  });

  if (method === "HEAD") {
    response.end();
    return;
  }

  response.end(buffer);
};

const resolveStaticFile = (
  clientDir: string,
  pathname: string,
): string | null => {
  if (!pathname.startsWith("/") || pathname.includes("\0")) return null;

  const trimmed = pathname.replace(/^\/+/, "");
  if (!trimmed) return null;

  const resolved = path.resolve(clientDir, trimmed);
  const rootPrefix = clientDir.endsWith(path.sep)
    ? clientDir
    : `${clientDir}${path.sep}`;

  return resolved.startsWith(rootPrefix) ? resolved : null;
};

export const createAdminServer = (options: AdminServerOptions): Server => {
  const clientDir = path.resolve(options.clientDir);
  const indexPath = path.join(clientDir, "index.html");
  const assetsPrefix = `${path.join(clientDir, "assets")}${path.sep}`;
  const runtimeConfigScript = serializeRuntimeConfig(
    options.apiUrl,
    options.consoleUrl,
  );
  let cachedIndexHtml: Promise<string> | undefined;

  const readIndexHtml = () => {
    cachedIndexHtml ??= readFile(indexPath, "utf8")
      .then(injectRuntimeConfigScript)
      .catch((error: unknown) => {
        cachedIndexHtml = undefined;
        throw error;
      });

    return cachedIndexHtml;
  };

  const handleRequest = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      writeResponse(
        response,
        405,
        { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" },
        "Method Not Allowed",
        request.method,
      );
      return;
    }

    let pathname: string;
    try {
      const parsed = new URL(request.url ?? "/", "http://127.0.0.1");
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      writeResponse(
        response,
        400,
        { "Content-Type": "text/plain; charset=utf-8" },
        "Bad Request",
        request.method,
      );
      return;
    }

    if (pathname === "/health/live") {
      writeResponse(
        response,
        200,
        {
          "Cache-Control": "no-store",
          "Content-Type": "application/json; charset=utf-8",
        },
        JSON.stringify({ status: "ok" }),
        request.method,
      );
      return;
    }

    if (pathname === "/runtime-config.js") {
      writeResponse(
        response,
        200,
        {
          "Cache-Control": "no-store",
          "Content-Type": "application/javascript; charset=utf-8",
        },
        runtimeConfigScript,
        request.method,
      );
      return;
    }

    const staticPath = resolveStaticFile(clientDir, pathname);
    if (staticPath && staticPath !== indexPath) {
      try {
        const entry = await stat(staticPath);
        if (entry.isFile()) {
          const content = await readFile(staticPath);
          const extension = path.extname(staticPath).toLowerCase();
          const cacheControl = staticPath.startsWith(assetsPrefix)
            ? "public, max-age=31536000, immutable"
            : "no-cache, max-age=0, must-revalidate";

          writeResponse(
            response,
            200,
            {
              "Cache-Control": cacheControl,
              "Content-Type":
                MIME_TYPES[extension] ?? "application/octet-stream",
            },
            content,
            request.method,
          );
          return;
        }
      } catch {
        // Fall through to 404 for hashed assets or SPA index fallback.
      }
    }

    if (pathname.startsWith("/assets/")) {
      writeResponse(
        response,
        404,
        {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
        "Not Found",
        request.method,
      );
      return;
    }

    const html = await readIndexHtml();
    writeResponse(
      response,
      200,
      {
        "Cache-Control": "no-cache, max-age=0, must-revalidate",
        "Content-Type": "text/html; charset=utf-8",
      },
      html,
      request.method,
    );
  };

  return createServer((request, response) => {
    void handleRequest(request, response).catch(() => {
      if (response.headersSent) {
        response.end();
        return;
      }

      writeResponse(
        response,
        500,
        { "Content-Type": "text/plain; charset=utf-8" },
        "Internal Server Error",
        request.method,
      );
    });
  });
};

const parseOriginUrl = (
  name: string,
  raw: string | undefined,
  fallback: string,
): string => {
  const candidate = (raw === undefined ? fallback : raw).trim();
  if (!candidate) {
    throw new Error(`${name} must be a non-empty http(s) URL.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid ${name}: ${candidate}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${name} protocol: ${parsed.protocol}`);
  }

  return candidate.replace(/\/+$/, "");
};

export interface AdminServerEnvironment {
  host: string;
  port: number;
  apiUrl: string;
  consoleUrl: string;
}

export const parseAdminServerEnvironment = (
  env: NodeJS.ProcessEnv = process.env,
): AdminServerEnvironment => {
  // Bind loopback by default so the admin server is reachable only through the
  // in-pod oauth2-proxy sidecar (probes check 127.0.0.1 inside the container).
  const host = env.HOST || "127.0.0.1";
  const port = Number(env.PORT || 3008);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }

  const apiUrl = parseOriginUrl(
    "API_URL",
    env.API_URL,
    "https://api.gradiated.com",
  );
  const consoleUrl = parseOriginUrl(
    "CONSOLE_URL",
    env.CONSOLE_URL,
    "https://console.gradiated.com",
  );

  return { host, port, apiUrl, consoleUrl };
};

const startFromEnvironment = () => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const clientDir = path.resolve(currentDir, "client");
  const { host, port, apiUrl, consoleUrl } = parseAdminServerEnvironment();

  const server = createAdminServer({ clientDir, apiUrl, consoleUrl });
  server.listen(port, host, () => {
    process.stdout.write(
      `${JSON.stringify({ level: "info", event: "admin_started", host, port })}\n`,
    );
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startFromEnvironment();
}

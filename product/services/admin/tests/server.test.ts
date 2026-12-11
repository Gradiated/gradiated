import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createAdminServer,
  parseAdminServerEnvironment,
} from "../src/server.js";

describe("admin static server", () => {
  let directory = "";
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "gradiated-admin-server-"));
    await mkdir(path.join(directory, "assets"), { recursive: true });
    await writeFile(
      path.join(directory, "index.html"),
      "<!doctype html><html><head><title>Admin</title></head><body><div id='root'></div></body></html>",
    );
    await writeFile(
      path.join(directory, "assets", "app-123.js"),
      "console.log('ok');",
    );
    await writeFile(path.join(directory, "favicon.ico"), "icon");

    const server = createAdminServer({
      clientDir: directory,
      apiUrl: "https://api.gradiated.com",
      consoleUrl: "https://console.gradiated.com",
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
    closeServer = () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
  });

  afterEach(async () => {
    if (closeServer) await closeServer();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("responds to health probes", async () => {
    const response = await fetch(`${baseUrl}/health/live`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("injects the runtime config script into index.html and serves runtime-config.js", async () => {
    const index = await fetch(`${baseUrl}/organizations/abc-123`);

    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toContain("text/html");
    expect(index.headers.get("cache-control")).toContain("no-cache");
    expect(index.headers.get("x-frame-options")).toBe("DENY");
    expect(await index.text()).toContain(
      '<script src="/runtime-config.js"></script>',
    );

    const config = await fetch(`${baseUrl}/runtime-config.js`);
    expect(config.status).toBe(200);
    expect(config.headers.get("cache-control")).toBe("no-store");
    expect(await config.text()).toBe(
      'window.__ADMIN_CONFIG__={"apiUrl":"https://api.gradiated.com","consoleUrl":"https://console.gradiated.com"};\n',
    );
  });

  it("escapes HTML-significant characters in runtime-config.js", async () => {
    await closeServer?.();
    const server = createAdminServer({
      clientDir: directory,
      apiUrl: "https://api.example.com/</script><img&>",
      consoleUrl: "https://console.example.com",
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address() as AddressInfo;
    closeServer = () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );

    const config = await fetch(
      `http://127.0.0.1:${address.port}/runtime-config.js`,
    );
    const body = await config.text();

    expect(body).not.toContain("</script>");
    expect(body).toContain("\\u003c/script\\u003e");
    expect(body).toContain("\\u0026");
  });

  it("serves hashed assets with immutable caching and returns 404 for missing assets", async () => {
    const asset = await fetch(`${baseUrl}/assets/app-123.js`);

    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(asset.headers.get("content-type")).toContain("javascript");
    expect(await asset.text()).toBe("console.log('ok');");

    const missing = await fetch(`${baseUrl}/assets/does-not-exist.js`);
    expect(missing.status).toBe(404);
  });

  it("serves root static files with revalidation and rejects non-GET methods", async () => {
    const icon = await fetch(`${baseUrl}/favicon.ico`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("cache-control")).toContain("no-cache");
    expect(await icon.text()).toBe("icon");

    const post = await fetch(`${baseUrl}/`, { method: "POST" });
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
  });

  it("never serves files outside the client directory on traversal paths", async () => {
    const parentSecret = path.join(path.dirname(directory), "secret.txt");
    await writeFile(parentSecret, "top-secret");

    try {
      const response = await fetch(`${baseUrl}/%2e%2e/secret.txt`);
      const body = await response.text();

      expect(body).not.toContain("top-secret");
      expect(body).toContain("<div id='root'></div>");
    } finally {
      await rm(parentSecret, { force: true });
    }
  });

  it("injects runtime config even on normalized index.html paths", async () => {
    for (const pathname of ["//index.html", "/assets/%2e%2e/index.html"]) {
      const response = await fetch(`${baseUrl}${pathname}`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).toContain('<script src="/runtime-config.js"></script>');
    }
  });

  it("retries reading index.html after a transient read failure", async () => {
    await rm(path.join(directory, "index.html"));
    const failed = await fetch(`${baseUrl}/`);
    expect(failed.status).toBe(500);

    await writeFile(
      path.join(directory, "index.html"),
      "<!doctype html><html><head><title>Recovered</title></head><body></body></html>",
    );
    const recovered = await fetch(`${baseUrl}/`);
    expect(recovered.status).toBe(200);
    expect(await recovered.text()).toContain(
      '<script src="/runtime-config.js"></script>',
    );
  });
});

describe("parseAdminServerEnvironment", () => {
  it("defaults API_URL and CONSOLE_URL to production origins", () => {
    expect(parseAdminServerEnvironment({})).toEqual({
      host: "127.0.0.1",
      port: 3008,
      apiUrl: "https://api.gradiated.com",
      consoleUrl: "https://console.gradiated.com",
    });
  });

  it("strips trailing slashes and rejects empty or invalid URLs", () => {
    expect(
      parseAdminServerEnvironment({
        HOST: "0.0.0.0",
        PORT: "4000",
        API_URL: "https://api.example.com///",
        CONSOLE_URL: "https://console.example.com/",
      }),
    ).toEqual({
      host: "0.0.0.0",
      port: 4000,
      apiUrl: "https://api.example.com",
      consoleUrl: "https://console.example.com",
    });

    expect(() => parseAdminServerEnvironment({ API_URL: "" })).toThrow(
      /API_URL/,
    );
    expect(() => parseAdminServerEnvironment({ API_URL: "not-a-url" })).toThrow(
      /API_URL/,
    );
    expect(() =>
      parseAdminServerEnvironment({ CONSOLE_URL: "javascript:alert(1)" }),
    ).toThrow(/CONSOLE_URL/);
    expect(() => parseAdminServerEnvironment({ PORT: "0" })).toThrow(/PORT/);
  });
});

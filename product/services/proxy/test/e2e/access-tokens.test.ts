// OAuth tokens through the proxy (docs/AUTH_TOKENS.md §6, §7 step 3). The shared
// gateway has no access-token verifier, so a forwarded token is its 401.
import { describe, expect, it } from "vitest";

import { expectPublicError } from "../../../gateway/test/integration/assertions.js";
import { useCases } from "../../../gateway/test/integration/case.js";
import type { Headers } from "../../../gateway/test/integration/http-client.js";
import {
  anthropicKey,
  CHAT,
  expectProxyError,
  openAiKey,
  providerModel,
  useProxy,
} from "./support/fixtures.js";

const { makeCase } = useCases();
const fixture = useProxy(makeCase);

const ACCESS = "grada_header.payload.signature";
const REFRESH = "gradr_refresh";

const FORWARDING = { PROXY_FORWARD_ACCESS_TOKENS: "true" };

describe("with access-token forwarding off", () => {
  it.each<[string, Headers]>([
    ["an access token", { authorization: `Bearer ${ACCESS}` }],
    [
      "an access token beside a provider key",
      { authorization: `Bearer ${ACCESS}`, "x-api-key": anthropicKey() },
    ],
    ["a refresh token", { authorization: `Bearer ${REFRESH}` }],
  ])("refuses %s as today, before any upstream", async (_, headers) => {
    const before = await fixture.proxy.responses("gateway");

    const response = await fixture.proxy.client.post(CHAT.path, {
      headers,
      json: CHAT.body(providerModel("openai")),
    });

    expectProxyError(response, "invalid_api_key");
    expect(fixture.provider.requests).toEqual([]);
    expect(await fixture.proxy.responses("gateway")).toBe(before);
  });
});

describe("with access-token forwarding on", () => {
  it.each<[string, () => Headers]>([
    ["alone", () => ({ authorization: `Bearer ${ACCESS}` })],
    [
      "beside an OpenAI key",
      () => ({ authorization: `Bearer ${ACCESS}`, "x-api-key": openAiKey() }),
    ],
    [
      "beside an Anthropic key",
      () => ({
        authorization: `Bearer ${ACCESS}`,
        "x-api-key": anthropicKey(),
      }),
    ],
    ["in x-api-key without Authorization", () => ({ "x-api-key": ACCESS })],
  ])(
    "forwards an access token %s to the gateway, never to a provider",
    async (_, headers) => {
      const proxy = await fixture.startProxy(FORWARDING);
      const before = await proxy.responses("gateway");

      const response = await proxy.client.post(CHAT.path, {
        headers: headers(),
        json: CHAT.body(providerModel("openai")),
      });

      expectPublicError(response, { code: "invalid_api_key" });
      expect(fixture.provider.requests).toEqual([]);
      expect(await proxy.responses("gateway")).toBe(before + 1);
    },
  );

  it.each<[string, Headers]>([
    ["as a bearer", { authorization: `Bearer ${REFRESH}` }],
    ["in x-api-key", { "x-api-key": REFRESH }],
    ["in x-gradiated-api-key", { "x-gradiated-api-key": REFRESH }],
    [
      "beside a provider key",
      { authorization: `Bearer ${REFRESH}`, "x-api-key": anthropicKey() },
    ],
  ])("refuses a refresh token %s locally", async (_, headers) => {
    const proxy = await fixture.startProxy(FORWARDING);
    const before = await proxy.responses("gateway");

    const response = await proxy.client.post(CHAT.path, {
      headers,
      json: CHAT.body(providerModel("openai")),
    });

    expectProxyError(response, "invalid_api_key");
    expect(fixture.provider.requests).toEqual([]);
    expect(await proxy.responses("gateway")).toBe(before);
  });

  it("never lets x-api-key carry a token past an Authorization header, relay off", async () => {
    const proxy = await fixture.startProxy({
      ...FORWARDING,
      PROXY_RELAY_ENABLED: "false",
    });
    const hosted = await fixture.hostedCase();

    const response = await proxy.client.post(CHAT.path, {
      headers: { authorization: `Bearer ${openAiKey()}`, "x-api-key": ACCESS },
      json: CHAT.body(hosted.model),
    });

    expectPublicError(response, { code: "invalid_api_key" });
    await hosted.expectNotDispatched();
  });

  it("refuses a token mixed with another value in one header, as today", async () => {
    const proxy = await fixture.startProxy(FORWARDING);
    const hosted = await fixture.hostedCase();
    const before = await proxy.responses("gateway");

    const response = await proxy.client.post(CHAT.path, {
      headers: {
        "x-gradiated-api-key": hosted.key,
        "x-api-key": [ACCESS, anthropicKey()],
      },
      json: CHAT.body(providerModel("anthropic")),
    });

    expectProxyError(response, "invalid_api_key");
    expect(fixture.provider.requests).toEqual([]);
    expect(await proxy.responses("gateway")).toBe(before);
    await hosted.expectNotDispatched();
  });

  it("still serves and relays grad_ keys as before", async () => {
    const proxy = await fixture.startProxy(FORWARDING);
    const hosted = await fixture.hostedCase();

    const served = await proxy.client.post(CHAT.path, {
      headers: { authorization: `Bearer ${hosted.key}` },
      json: CHAT.body(hosted.model),
    });
    expect(served.status, served.text).toBe(200);
    await hosted.settled(served);

    const relayed = await proxy.client.post(CHAT.path, {
      headers: {
        authorization: `Bearer ${openAiKey()}`,
        "x-gradiated-api-key": hosted.key,
      },
      json: CHAT.body(providerModel("openai")),
    });
    expect(relayed.status, relayed.text).toBe(200);
    expect(fixture.provider.requests).toHaveLength(1);
  });
});

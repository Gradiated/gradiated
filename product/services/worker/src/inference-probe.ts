import { randomUUID } from "node:crypto";
import { modelSupportedUses } from "@gradiated/contracts/model-catalog";
import { TypeSafeClient, choice } from "@typesafe-ai/sdk";
import OpenAI from "openai";
import type { ModelVerification } from "./model-verification.js";

export const INFERENCE_PROBE_TIMEOUT_MS = 10_000;

export const probeModel = async (options: ModelVerification): Promise<void> => {
  const targetedFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (options.deploymentId)
      request.headers.set("x-gradiated-deployment-id", options.deploymentId);
    else if (
      options.protocol === "system_one" &&
      modelSupportedUses(options.modelId).includes("routing")
    )
      request.headers.set("x-gradiated-router-canary", "1");

    const response = await (options.fetch ?? fetch)(request);
    if (
      response.ok &&
      ((options.deploymentId &&
        response.headers.get("x-gradiated-deployment-id") !==
          options.deploymentId) ||
        !response.headers.get("x-gradiated-generation-id"))
    )
      throw new Error("Invalid inference probe identity");

    return response;
  };
  if (options.protocol === "system_one") {
    const client = new TypeSafeClient({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
      defaultModel: options.modelId,
      fetch: targetedFetch,
      retry: { maxRetries: 0 },
      timeout: INFERENCE_PROBE_TIMEOUT_MS,
    });
    const result = await client.systemOne(
      {
        state: { message: "Payment question", probe: randomUUID() },
        questions: {
          category: choice("Choose a department", {
            billing: "Payments",
            technical: "Software",
          }),
        },
      },
      { signal: options.signal },
    );
    if (
      result.model !== options.modelId ||
      !(result.usage?.input_tokens > 0) ||
      result.answers.category.type !== "choice" ||
      !["billing", "technical"].includes(result.answers.category.choice)
    )
      throw new Error("Invalid inference probe decision");

    return;
  }

  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: `${options.baseURL.replace(/\/$/, "")}/v1`,
    fetch: targetedFetch,
    maxRetries: 0,
    timeout: INFERENCE_PROBE_TIMEOUT_MS,
  });
  const result = await client.chat.completions.create(
    {
      model: options.modelId,
      messages: [{ role: "user", content: `Probe ${randomUUID()}\nHi` }],
      max_tokens: 8,
      temperature: 0,
    },
    { signal: options.signal },
  );
  if (
    result.model !== options.modelId ||
    !result.id ||
    !(result.usage?.completion_tokens && result.usage.completion_tokens > 0) ||
    !["stop", "length"].includes(result.choices[0]?.finish_reason ?? "")
  )
    throw new Error("Invalid inference probe completion");
};

export type TokenSource = (renew: boolean) => Promise<string>;

const requestUrl = (input: RequestInfo | URL) =>
  new URL(input instanceof Request ? input.url : String(input));

// The SDK retries thrown fetch errors as network failures; a refused token is
// an authentication failure, so it becomes a 401 problem response instead.
const tokenUnavailable = (error: unknown) =>
  Response.json(
    {
      status: 401,
      code: "training_token_unavailable",
      detail:
        error instanceof Error && error.message
          ? error.message
          : "Could not sign in to training.",
    },
    { status: 401, headers: { "Content-Type": "application/problem+json" } },
  );

// Adds the training JWT to requests for grad's API only, so presigned storage
// URLs never receive it. A 401 renews the token once and resends the request.
export const authorizedFetch =
  ({
    apiOrigin,
    token,
    fetch: send = (input, init) => globalThis.fetch(input, init),
  }: {
    apiOrigin: string;
    token: TokenSource;
    fetch?: typeof globalThis.fetch;
  }): typeof globalThis.fetch =>
  async (input, init) => {
    if (requestUrl(input).origin !== apiOrigin) return send(input, init);

    // Sending a Request consumes its body, so the resend after a 401 needs a
    // copy taken before the first send (openapi-fetch passes a Request). GET
    // and HEAD have no body and are sent twice as is; the method decides, as
    // some browsers don't expose Request.body. Large uploads go to presigned
    // URLs with the plain fetch, so a copied body here is small.
    const resend =
      input instanceof Request && !["GET", "HEAD"].includes(input.method)
        ? input.clone()
        : input;

    const attempt = async (request: RequestInfo | URL, renew: boolean) => {
      const headers = new Headers(
        init?.headers ??
          (request instanceof Request ? request.headers : undefined),
      );

      try {
        headers.set("Authorization", `Bearer ${await token(renew)}`);
      } catch (error) {
        return tokenUnavailable(error);
      }

      return send(request, { ...init, headers });
    };

    const response = await attempt(input, false);
    if (response.status !== 401) return response;

    await response.body?.cancel();

    return attempt(resend, true);
  };

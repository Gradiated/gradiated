import { randomBytes, timingSafeEqual } from "node:crypto";

// docs/AUTH_TOKENS.md §5: a service-account assertion is accepted only on a
// request that came through the in-cluster listener. That listener marks the
// request it forwards to the token endpoint with this process's nonce, which
// never leaves the process, so a request from the public listener cannot
// carry it.
export const IN_CLUSTER_HEADER = "x-gradiated-in-cluster";

const nonce = Buffer.from(randomBytes(32).toString("base64url"));

export const markInCluster = (headers: Headers) => {
  headers.set(IN_CLUSTER_HEADER, nonce.toString());
};

export const isInCluster = (headers: Headers | undefined | null) => {
  const presented = headers?.get(IN_CLUSTER_HEADER);
  if (!presented) return false;

  const bytes = Buffer.from(presented);

  return bytes.length === nonce.length && timingSafeEqual(bytes, nonce);
};

export const IN_CLUSTER_TOKEN_PATH = "/api/auth/oauth2/token";

// The in-cluster listener's token endpoint: the public token endpoint, with
// the request marked as in-cluster.
export const createInClusterTokenEndpoint =
  (
    publicFetch: (request: Request) => Response | Promise<Response>,
    baseUrl: string,
  ) =>
  async (request: Request) => {
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    markInCluster(headers);

    return publicFetch(
      new Request(new URL(IN_CLUSTER_TOKEN_PATH, baseUrl), {
        method: "POST",
        headers,
        body: await request.text(),
      }),
    );
  };

import { z } from "zod";

import { providerInstanceId } from "./ids.js";

const API = "https://api.tailscale.com/api/v2";

export type OAuthCredentials = () => Promise<{
  client_id: string;
  client_secret: string;
}>;

const accessToken = async (
  request: typeof fetch,
  credentials: OAuthCredentials,
) => {
  const response = await request(`${API}/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({
      ...(await credentials()),
      grant_type: "client_credentials",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`Tailscale OAuth returned ${response.status}`);

  return z
    .object({ access_token: z.string().min(1) })
    .parse(await response.json()).access_token;
};

const singleUseKey = async (
  tag: string,
  description: string,
  request: typeof fetch,
  credentials: OAuthCredentials,
  ephemeral = false,
) => {
  const token = await accessToken(request, credentials);
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const created = await request(`${API}/tailnet/-/keys`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      capabilities: {
        devices: {
          create: {
            reusable: false,
            ephemeral,
            preauthorized: true,
            tags: [tag],
          },
        },
      },
      expirySeconds: 3600,
      description,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!created.ok)
    throw new Error(`Tailscale key creation returned ${created.status}`);

  const { key, id } = z
    .object({
      key: z.string().startsWith("tskey-auth-"),
      id: z.string().min(1),
    })
    .parse(await created.json());

  return {
    key,
    id,
    revoke: () => revokeAuthKey(id, request, credentials, token),
  };
};

// Revokes a key by ID, so a key minted before an operator restart can still be
// revoked after it.
export const revokeAuthKey = async (
  id: string,
  request: typeof fetch,
  credentials: OAuthCredentials,
  token?: string,
): Promise<void> => {
  const bearer = token ?? (await accessToken(request, credentials));
  const revoked = await request(
    `${API}/tailnet/-/keys/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${bearer}` },
      signal: AbortSignal.timeout(30_000),
    },
  );
  // A slow re-image can outlast the OAuth token used to mint the key.
  if (revoked.status === 401 && token)
    return revokeAuthKey(id, request, credentials);
  if (!revoked.ok && revoked.status !== 404)
    throw new Error(`Tailscale key revocation returned ${revoked.status}`);
};

export const tailscaleAuthKey = async (
  instanceId: string,
  request: typeof fetch = fetch,
  credentials: OAuthCredentials,
) =>
  singleUseKey(
    "tag:gpu-inference",
    `GPU ${z.uuid().parse(instanceId)}`,
    request,
    credentials,
  );

// For a RunPod pod or an EC2 instance, by its provider instance ID. Tailscale
// removes an ephemeral key's device by itself once it goes offline.
export const bootstrapAuthKey = async (
  instanceId: string,
  request: typeof fetch = fetch,
  credentials: OAuthCredentials,
  ephemeral = false,
) =>
  singleUseKey(
    "tag:gpu-bootstrap",
    `GPU bootstrap ${providerInstanceId.parse(instanceId)}`,
    request,
    credentials,
    ephemeral,
  );

const deviceSchema = z.object({
  nodeId: z.string().min(1),
  name: z.string(),
  hostname: z.string(),
  addresses: z.array(z.string()),
  tags: z.array(z.string()).nullish(),
  created: z.string(),
  connectedToControl: z.boolean().optional(),
  // Omitted while the device is connected.
  lastSeen: z.string().optional(),
});

const tailnetAddress = (address: string) =>
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(address);

const instanceDevices = async (
  instanceId: string,
  request: typeof fetch,
  credentials: OAuthCredentials,
) => {
  const token = await accessToken(request, credentials);
  const api = (path: string, init: RequestInit = {}) =>
    request(`${API}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });
  const response = await api("/tailnet/-/devices");
  if (!response.ok)
    throw new Error(`Tailscale device listing returned ${response.status}`);

  const hostname = `gpu-${z.uuid().parse(instanceId)}`;
  // Tailscale renames a device whose name is taken to <name>-1, -2, ...
  const label = new RegExp(`^${hostname}(-\\d+)?$`);
  const devices = z
    .object({ devices: z.array(deviceSchema) })
    .parse(await response.json())
    .devices.filter(
      (device) =>
        (device.tags ?? []).includes("tag:gpu-inference") &&
        (device.hostname === hostname ||
          label.test(device.name.split(".")[0]!)),
    );
  return { api, hostname, devices };
};

// A re-imaged pod joins as a new device, and Tailscale names it gpu-<id>-1
// while the device from its previous boot is listed. Removing the old devices
// first keeps the MagicDNS name gpu-<id> that the cluster routes to.
export type InstanceTailnet = {
  // A tag:gpu-inference device for gpu-<id> is connected to control.
  connected: boolean;
  // When control last saw any such device; undefined if there is none.
  lastSeen?: string;
  address?: string;
};

// What Tailscale's control plane knows of a host, independent of whether the
// operator can reach it.
export const instanceTailnet = async (
  instanceId: string,
  request: typeof fetch,
  credentials: OAuthCredentials,
): Promise<InstanceTailnet> => {
  const { devices, hostname } = await instanceDevices(
    instanceId,
    request,
    credentials,
  );
  const connected = devices.some(
    (device) => device.connectedToControl !== false,
  );
  const seen = devices
    .map((device) => device.lastSeen)
    .filter((value): value is string => value !== undefined)
    .sort()
    .at(-1);
  const [device] = devices;
  const address =
    devices.length === 1 &&
    device?.connectedToControl !== false &&
    device?.hostname === hostname &&
    device.name.split(".")[0] === hostname
      ? device.addresses.find(tailnetAddress)
      : undefined;
  return {
    connected,
    ...(seen && { lastSeen: seen }),
    ...(address && { address }),
  };
};

// Whether any tag:gpu-inference device, online or not, uses gpu-<id>: the
// host enrolled and promoted at least once.
export const instanceHasDevice = async (
  instanceId: string,
  request: typeof fetch,
  credentials: OAuthCredentials,
) =>
  (await instanceDevices(instanceId, request, credentials)).devices.length > 0;

export const releaseInstanceName = async (
  instanceId: string,
  request: typeof fetch = fetch,
  credentials: OAuthCredentials,
) => {
  const { api, hostname, devices } = await instanceDevices(
    instanceId,
    request,
    credentials,
  );
  if (devices.some((device) => device.connectedToControl !== false))
    throw new Error(
      `A connected tag:gpu-inference device already uses ${hostname}`,
    );

  for (const device of devices) {
    const removed = await api(`/device/${encodeURIComponent(device.nodeId)}`, {
      method: "DELETE",
    });
    if (!removed.ok && removed.status !== 404)
      throw new Error(`Tailscale device removal returned ${removed.status}`);
  }
  return devices.length;
};

// Re-authentication registers the promoted pod as a new device, which
// the registration client's netmap cannot see. Its MagicDNS name must be exactly gpu-<id>.
export const claimInstanceName = async (
  instanceId: string,
  since: Date,
  request: typeof fetch = fetch,
  credentials: OAuthCredentials,
) => {
  const { api, hostname, devices } = await instanceDevices(
    instanceId,
    request,
    credentials,
  );
  const device = devices
    .filter(
      (device) =>
        device.hostname === hostname &&
        Date.parse(device.created) >= since.getTime(),
    )
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))[0];
  const address = device?.addresses.find(tailnetAddress);
  if (!device || !address)
    throw new Error(`${hostname} has no new tag:gpu-inference device`);

  if (devices.some((other) => other !== device))
    throw new Error(`Another tag:gpu-inference device still uses ${hostname}`);
  if (device.name.split(".")[0] !== hostname) {
    const renamed = await api(
      `/device/${encodeURIComponent(device.nodeId)}/name`,
      { method: "POST", body: JSON.stringify({ name: hostname }) },
    );
    if (!renamed.ok)
      throw new Error(`Tailscale device rename returned ${renamed.status}`);
  }
  return address;
};

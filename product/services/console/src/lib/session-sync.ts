import { usePlaygroundStore } from "@/store/playground";
import { useWorkspaceSelection } from "@/store/workspace-selection";

export const SESSION_REVISION_KEY = "gradiated-session-revision";
export const SESSION_IDENTITY_KEY = "gradiated-session-identity";
export const SESSION_SOURCE = crypto.randomUUID();

let localRevision: string | null = null;
let activeTabIdentity: string | null = null;
let identitySwitchInFlight = false;

export const SESSION_IDENTITY_HEADER = "X-Gradiated-Session-Identity";

export const getActiveTabIdentity = () => activeTabIdentity;

export const setActiveTabIdentity = (identity: string | null) => {
  activeTabIdentity = identity;
};

export const sessionChannel = () => {
  try {
    return new BroadcastChannel(SESSION_REVISION_KEY);
  } catch {
    return null;
  }
};

export const sessionRevision = () => {
  try {
    return localStorage.getItem(SESSION_REVISION_KEY);
  } catch {
    return null;
  }
};

export const syncSessionRevision = () => {
  localRevision = sessionRevision();
};

export const hasExternalRevisionChange = () =>
  sessionRevision() !== localRevision;

export const identityKey = (
  user: { id: string; impersonated_by?: string | null } | undefined,
): string | null => (user ? `${user.id}:${user.impersonated_by ?? ""}` : null);

export const storedIdentity = () => {
  try {
    return localStorage.getItem(SESSION_IDENTITY_KEY);
  } catch {
    return null;
  }
};

export const clearStoredIdentity = () => {
  try {
    localStorage.removeItem(SESSION_IDENTITY_KEY);
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
};

export const resetIdentityState = () => {
  useWorkspaceSelection.getState().reset();
  usePlaygroundStore.getState().reset();
};

export const announceSessionChange = () => {
  const next = crypto.randomUUID();
  try {
    localStorage.setItem(SESSION_REVISION_KEY, next);
    localRevision = next;
  } catch {
    localRevision = sessionRevision();
    // BroadcastChannel still reaches other tabs when storage is unavailable.
  }
  const channel = sessionChannel();
  channel?.postMessage(SESSION_SOURCE);
  channel?.close();
};

export const reconcileStoredIdentity = (
  user: { id: string; impersonated_by?: string | null } | undefined,
) => {
  const next = identityKey(user);
  if (next === null) return false;

  let previous: string | null;
  try {
    previous = localStorage.getItem(SESSION_IDENTITY_KEY);
    localStorage.setItem(SESSION_IDENTITY_KEY, next);
  } catch {
    // When storage is unavailable, there is no persisted state to clear and
    // broadcasting on every /me read would reload sibling tabs in a loop.
    return false;
  }

  if (
    (previous !== null && previous !== next) ||
    (previous === null && Boolean(user?.impersonated_by))
  ) {
    resetIdentityState();
    announceSessionChange();
    return true;
  }

  return false;
};

export const isIdentitySwitchInFlight = () => identitySwitchInFlight;

export const switchConsoleIdentity = (destination: string) => {
  identitySwitchInFlight = true;
  clearStoredIdentity();
  announceSessionChange();
  try {
    resetIdentityState();
  } finally {
    window.location.assign(destination);
  }
};

type IdentityVerifier = () => Promise<void>;

let identityVerifier: IdentityVerifier | null = null;

export const registerIdentityVerifier = (verifier: IdentityVerifier | null) => {
  identityVerifier = verifier;
};

export const verifyIdentityBeforeWrite = async () => {
  await identityVerifier?.();
};

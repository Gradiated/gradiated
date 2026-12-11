import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { getCurrentUser, type CurrentUser } from "@/api/queries";
import {
  announceSessionChange,
  hasExternalRevisionChange,
  identityKey,
  isIdentitySwitchInFlight,
  registerIdentityVerifier,
  resetIdentityState,
  sessionChannel,
  SESSION_REVISION_KEY,
  SESSION_SOURCE,
  setActiveTabIdentity,
  syncSessionRevision,
} from "@/lib/session-sync";

const identityChangedError = () =>
  new DOMException("Session identity changed.", "AbortError");

export const SessionSync = () => {
  const client = useQueryClient();

  useEffect(() => {
    syncSessionRevision();
    const channel = sessionChannel();
    let reloading = false;
    let observedIdentity = identityKey(
      client.getQueryData<CurrentUser>(["me"]),
    );
    setActiveTabIdentity(observedIdentity);
    let needsIdentityCheck = false;
    let activeCheck: Promise<void> | null = null;

    const reload = () => {
      if (reloading || isIdentitySwitchInFlight()) return;

      reloading = true;
      try {
        client.clear();
        resetIdentityState();
      } finally {
        window.location.reload();
      }
    };

    const handleIdentityChange = () => {
      if (reloading || isIdentitySwitchInFlight()) return;

      announceSessionChange();
      reload();
    };

    const reconcileIdentity = (): Promise<void> => {
      if (reloading || isIdentitySwitchInFlight()) {
        return Promise.reject(identityChangedError());
      }

      if (hasExternalRevisionChange()) {
        reload();
        return Promise.reject(identityChangedError());
      }

      if (observedIdentity === null) return Promise.resolve();

      activeCheck ??= (async () => {
        const user = await client.fetchQuery({
          queryKey: ["me"],
          queryFn: getCurrentUser,
          staleTime: 0,
        });
        const nextIdentity = identityKey(user);

        if (
          reloading ||
          isIdentitySwitchInFlight() ||
          (nextIdentity !== null &&
            observedIdentity !== null &&
            nextIdentity !== observedIdentity)
        ) {
          handleIdentityChange();
          throw identityChangedError();
        }

        needsIdentityCheck = false;
      })().finally(() => {
        activeCheck = null;
      });

      return activeCheck;
    };

    const synchronize = () => {
      void reconcileIdentity().catch(() => {});
    };

    const markNeedsCheck = () => {
      if (observedIdentity !== null) needsIdentityCheck = true;
    };

    registerIdentityVerifier(async () => {
      if (reloading || isIdentitySwitchInFlight()) throw identityChangedError();

      if (hasExternalRevisionChange()) {
        reload();
        throw identityChangedError();
      }

      if (activeCheck) {
        await activeCheck;
        return;
      }

      if (needsIdentityCheck && observedIdentity !== null) {
        await reconcileIdentity();
      }
    });

    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] !== "me") return;

      if (event.type === "removed") {
        if (!reloading) {
          observedIdentity = null;
          setActiveTabIdentity(null);
          needsIdentityCheck = false;
        }
        return;
      }

      if (event.query.state.status !== "success") return;

      const nextIdentity = identityKey(
        event.query.state.data as CurrentUser | undefined,
      );
      if (nextIdentity === null) return;

      if (observedIdentity === null) {
        observedIdentity = nextIdentity;
        setActiveTabIdentity(nextIdentity);
      } else if (nextIdentity !== observedIdentity) {
        handleIdentityChange();
      }
    });

    const broadcastChanged = (event: MessageEvent<unknown>) => {
      if (typeof event.data === "string" && event.data !== SESSION_SOURCE)
        reload();
    };
    channel?.addEventListener("message", broadcastChanged);

    const storageChanged = (event: StorageEvent) => {
      if (event.key === SESSION_REVISION_KEY && hasExternalRevisionChange())
        reload();
    };

    const visibilityChanged = () => {
      if (document.visibilityState === "hidden") {
        markNeedsCheck();
      } else if (document.visibilityState === "visible") {
        synchronize();
      }
    };

    window.addEventListener("storage", storageChanged);
    window.addEventListener("blur", markNeedsCheck);
    window.addEventListener("focus", synchronize);
    document.addEventListener("visibilitychange", visibilityChanged);

    return () => {
      registerIdentityVerifier(null);
      setActiveTabIdentity(null);
      unsubscribe();
      channel?.close();
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("blur", markNeedsCheck);
      window.removeEventListener("focus", synchronize);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [client]);

  return null;
};

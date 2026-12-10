import { useCallback, useEffect, useState } from "react";

import { storageGet, storageRemove, storageSet } from "@/lib/safe-storage";

/* True the first time this person opens a page in this browser, and never
   again. Decided once the user is known (the session loads after the
   page's first render). The visit counts only once the page has actually
   shown its celebration and called seen(), so a redirect away first (to
   onboarding, say) doesn't use it up; a refresh mid-celebration doesn't
   replay it. Without storage there's no celebration, rather than one on
   every visit. */
export const useFirstVisit = (page: string, userId: string | undefined) => {
  const key = userId ? `gradiated:first-visit:${page}:${userId}` : null;
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!key || storageGet(key)) return;
    // A probe: storage that drops writes would otherwise celebrate forever.
    const probe = `${key}:probe`;
    storageSet(probe, "1");
    if (storageGet(probe)) setShow(true);
    storageRemove(probe);
  }, [key]);

  const seen = useCallback(() => {
    if (key) storageSet(key, new Date().toISOString());
  }, [key]);

  return { show, seen, done: () => setShow(false) };
};

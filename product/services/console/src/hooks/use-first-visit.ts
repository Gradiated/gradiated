import { useEffect, useState } from "react";

/* True the first time this person opens a page in this browser, and never
   again. Decided once the user is known (the session loads after the
   page's first render), and recorded the moment it's seen, so a refresh
   mid-celebration doesn't replay it. */
export const useFirstVisit = (page: string, userId: string | undefined) => {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!userId) return;
    const key = `gradiated:first-visit:${page}:${userId}`;
    try {
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, new Date().toISOString());
      setShow(true);
    } catch {
      // Storage unavailable: skip the celebration rather than repeat it.
    }
  }, [page, userId]);

  return { show, done: () => setShow(false) };
};

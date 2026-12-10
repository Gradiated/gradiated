import { setupWorker } from "msw/browser";

import { handlers } from "@/demo/handlers";
import { loadState } from "@/demo/state";
import { markCliSignedIn, readCliSignedIn } from "@/lib/quickstart";
import { storybookUserId, workspaceId } from "@/stories/handlers";

const EPOCH_KEY = "gradiated:demo:epoch";
const POLL_MS = 1_000;

/* A reset from the CLI starts the browser over too. */
const forgetOnReset = (epoch: number) => {
  if (localStorage.getItem(EPOCH_KEY) === String(epoch)) return;

  Object.keys(localStorage)
    .filter((key) => key.startsWith("gradiated:"))
    .forEach((key) => localStorage.removeItem(key));
  localStorage.setItem(EPOCH_KEY, String(epoch));
};

export const startDemo = async () => {
  const state = await loadState();
  forgetOnReset(state.epoch);

  await setupWorker(...handlers).start({
    onUnhandledRequest: "bypass",
    quiet: true,
    serviceWorker: { url: "/mockServiceWorker.js" },
  });

  setInterval(() => {
    void loadState().then((next) => {
      if (next.epoch !== Number(localStorage.getItem(EPOCH_KEY))) {
        forgetOnReset(next.epoch);
        window.location.assign("/login");
      }

      /* The dummy CLI signs in as the demo's one person and workspace. */
      if (next.cliSignedIn && !readCliSignedIn(storybookUserId, workspaceId))
        markCliSignedIn(storybookUserId, workspaceId);
    });
  }, POLL_MS);
};

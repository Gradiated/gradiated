export const CONSOLE_BASE_URL =
  import.meta.env.VITE_CONSOLE_BASE_URL ||
  (import.meta.env.DEV
    ? "http://localhost:3000"
    : "https://console.gradiated.com");

export const SAND_TO_THOUGHT_URL = "/library/sand-to-thought/";

/* Sign-up is closed: every way into the console leads here instead. */
export const WAITLIST_URL = "/waitlist/";

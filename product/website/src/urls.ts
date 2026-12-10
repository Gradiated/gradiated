export const CONSOLE_BASE_URL = (
  import.meta.env.VITE_CONSOLE_BASE_URL ||
  (import.meta.env.DEV
    ? "http://localhost:3000"
    : "https://console.gradiated.com")
).replace(/\/+$/, "");

export const SAND_TO_THOUGHT_URL = "/library/sand-to-thought/";

/* `from=website` has the console's sign-in pick up the rail's exit (dark,
   then the form and stickers come in). */
export const LOGIN_URL = `${CONSOLE_BASE_URL}/login?from=website`;

/* The console takes post-training sign-ins straight to training onboarding. */
export const POST_TRAINING_LOGIN_URL = `${LOGIN_URL}&journey=post-training`;

/* Sign in, then on to a console page. */
export const loginThen = (path: string) =>
  `${LOGIN_URL}&next=${encodeURIComponent(path)}`;

/* Whether a link goes to the console's sign-in. */
export const isLoginUrl = (href: string) => {
  try {
    const url = new URL(href);
    const login = new URL(LOGIN_URL);

    return url.origin === login.origin && url.pathname === login.pathname;
  } catch {
    return false;
  }
};

export const GRAD_REPO_URL = "https://github.com/Gradiated/grad";

/* The community's Discord invite. Until there is one, the roadmap's
   "Join our Discord" link stays hidden. */
export const DISCORD_URL: string | undefined = undefined;

export const CONSOLE_BASE_URL =
  import.meta.env.VITE_CONSOLE_BASE_URL ||
  (import.meta.env.DEV
    ? "http://localhost:3000"
    : "https://console.gradiated.com");

export const SAND_TO_THOUGHT_URL = "/library/sand-to-thought/";

/* `from=website` has the console's sign-in pick up the rail's exit (dark,
   then the form and stickers come in). */
export const LOGIN_URL = `${CONSOLE_BASE_URL}/login?from=website`;

/* The console takes post-training sign-ins straight to training onboarding. */
export const POST_TRAINING_LOGIN_URL = `${LOGIN_URL}&journey=post-training`;

export const GRAD_REPO_URL = "https://github.com/Gradiated/grad";

export const DISCORD_URL = "https://discord.gg/TODO";

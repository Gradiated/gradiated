export const CONSOLE_BASE_URL =
  import.meta.env.VITE_CONSOLE_BASE_URL ||
  (import.meta.env.DEV
    ? "http://localhost:3000"
    : "https://console.gradiated.com");

export const SAND_TO_THOUGHT_URL = "/library/sand-to-thought/";

export const LOGIN_URL = `${CONSOLE_BASE_URL}/login`;

/* The console takes post-training sign-ins straight to training onboarding. */
export const POST_TRAINING_LOGIN_URL = `${LOGIN_URL}?journey=post-training`;

export const GRAD_REPO_URL = "https://github.com/Gradiated/grad";

export const DISCORD_URL = "https://discord.gg/TODO";

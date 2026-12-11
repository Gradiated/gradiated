export interface AdminRuntimeConfig {
  apiUrl: string;
  consoleUrl: string;
}

declare global {
  interface Window {
    __ADMIN_CONFIG__?: Partial<AdminRuntimeConfig>;
  }
}

const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

export const resolveAdminConfig = (
  runtime?: Partial<AdminRuntimeConfig>,
  env?: { VITE_API_URL?: string; VITE_CONSOLE_URL?: string },
): AdminRuntimeConfig => ({
  apiUrl: trimTrailingSlash(runtime?.apiUrl ?? env?.VITE_API_URL ?? ""),
  consoleUrl: trimTrailingSlash(
    runtime?.consoleUrl ?? env?.VITE_CONSOLE_URL ?? "http://localhost:3000",
  ),
});

export const adminConfig = resolveAdminConfig(
  typeof window !== "undefined" ? window.__ADMIN_CONFIG__ : undefined,
  {
    VITE_API_URL: import.meta.env.VITE_API_URL,
    VITE_CONSOLE_URL: import.meta.env.VITE_CONSOLE_URL,
  },
);

export const consoleDestinationUrl = (
  path: string,
  consoleUrl: string = adminConfig.consoleUrl,
) =>
  `${trimTrailingSlash(consoleUrl)}${path.startsWith("/") ? path : `/${path}`}`;

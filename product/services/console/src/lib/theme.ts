import { useSyncExternalStore } from "react";

/* One theme for the whole console, chosen on the onboarding screens or in
   the app's header: dark first, as the onboarding is designed, with light
   as the option. Kept per browser. */
export type Theme = "dark" | "light";

const THEME_KEY = "gradiated:stage-theme";
const listeners = new Set<() => void>();

export const readTheme = (): Theme =>
  window.localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";

/* The app's colours follow the .dark class on <html>. The onboarding's
   stage sets its own, from the same choice. */
export const applyTheme = (theme: Theme = readTheme()) => {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
};

export const setTheme = (theme: Theme) => {
  window.localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
  listeners.forEach((listener) => listener());
};

export const useTheme = () =>
  useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    readTheme,
    () => "dark" as Theme,
  );

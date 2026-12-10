import { useSyncExternalStore } from "react";
import { storageGet, storageSet } from "@/lib/safe-storage";

/* One theme for the whole console, chosen on the onboarding screens or in
   the account menu: light unless dark was chosen. Kept per browser. */
export type Theme = "dark" | "light";

const THEME_KEY = "gradiated:stage-theme";
const listeners = new Set<() => void>();

export const readTheme = (): Theme =>
  storageGet(THEME_KEY) === "dark" ? "dark" : "light";

/* The app's colours follow the .dark class on <html>. The onboarding's
   stage sets its own, from the same choice. */
export const applyTheme = (theme: Theme = readTheme()) => {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
};

export const setTheme = (theme: Theme) => {
  storageSet(THEME_KEY, theme);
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
    () => "light" as Theme,
  );

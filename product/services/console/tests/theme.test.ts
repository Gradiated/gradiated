import { beforeEach, describe, expect, it, vi } from "vitest";

import { holdTheme, readTheme, releaseTheme, setTheme } from "@/lib/theme";

const stored = new Map<string, string>();
const classes = new Set<string>();

beforeEach(() => {
  stored.clear();
  classes.clear();
  releaseTheme();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    },
  });
  vi.stubGlobal("document", {
    documentElement: {
      classList: {
        toggle: (name: string, on: boolean) =>
          on ? classes.add(name) : classes.delete(name),
      },
      style: {},
    },
  });
});

describe("holding a theme", () => {
  it("shows dark for a while without saving it", () => {
    setTheme("light");
    holdTheme("dark");

    expect(readTheme()).toBe("dark");
    expect(classes.has("dark")).toBe(true);
    expect(stored.get("gradiated:stage-theme")).toBe("light");

    releaseTheme();

    expect(readTheme()).toBe("light");
    expect(classes.has("dark")).toBe(false);
  });

  it("gives way to a theme the user picks", () => {
    holdTheme("dark");
    setTheme("light");
    releaseTheme();

    expect(readTheme()).toBe("light");
    expect(stored.get("gradiated:stage-theme")).toBe("light");
  });
});

import { useEffect } from "react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { AppRoutes } from "../App";
import { PapersRouteView } from "../pages/PapersRoutes";
import { applyTheme, storeTheme, type ThemeId } from "../theme";

const STORY_STORAGE_KEYS = [
  "gradiated:model-roadmap-preview:v1",
  "gr-strip",
  "gradiated:docs-language",
];

const renderPapers = (slug?: string): ReactElement => (
  <PapersRouteView slug={slug} />
);

export const MOBILE_VIEWPORT = {
  viewport: { value: "mobile", isRotated: false },
} as const;

export const DESKTOP_VIEWPORT = {
  viewport: { value: "desktop", isRotated: false },
} as const;

export const DARK_THEME = {
  theme: "dark" as ThemeId,
} as const;

const resetStoryBrowserState = (theme: ThemeId): void => {
  try {
    for (const key of STORY_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }

    storeTheme(theme);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }

  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
  }
};

export const WebsitePage = ({
  path = "/",
  theme = "taupe",
}: {
  path?: string;
  theme?: ThemeId;
}): ReactElement => {
  resetStoryBrowserState(theme);

  useEffect(() => {
    document
      .querySelectorAll<HTMLElement>(".gr-root")
      .forEach((root) => applyTheme(root, theme));
  }, [theme]);

  return (
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes renderPapers={renderPapers} />
    </MemoryRouter>
  );
};

export const pageMeta = {
  component: WebsitePage,
  // Key by story and theme so switching stories or themes never leaks route or local state.
  render: (args, { globals, id }) => {
    const theme = (globals.theme as ThemeId | undefined) ?? "taupe";

    return <WebsitePage key={`${id}-${theme}`} {...args} theme={theme} />;
  },
} satisfies Meta<typeof WebsitePage>;

export type WebsitePageStory = StoryObj<typeof pageMeta>;

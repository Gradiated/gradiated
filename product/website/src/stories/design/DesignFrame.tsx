import { useLayoutEffect, useRef } from "react";
import type { ReactElement, ReactNode } from "react";

import { applyTheme } from "../../theme";
import type { ThemeId } from "../../theme";

/** A component story's ground: the site root, in the toolbar's theme, so the
 *  component meets the same tokens it does on a page. */
export const DesignFrame = ({
  children,
  theme,
}: {
  children: ReactNode;
  theme: ThemeId;
}): ReactElement => {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (root.current) applyTheme(root.current, theme);
  }, [theme]);

  return (
    <div
      className="gr-root"
      ref={root}
      style={{
        minHeight: "100vh",
        padding: 48,
        background: "var(--color-substrate)",
      }}
    >
      <div style={{ maxWidth: 720, display: "grid", gap: 48 }}>{children}</div>
    </div>
  );
};

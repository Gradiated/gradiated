import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactElement } from "react";

import { PIXEL_ICONS } from "../../components/design/pixel-icons.generated";

type Name = keyof typeof PIXEL_ICONS;

const Enlarged = ({ name, cell }: { name: Name; cell: number }) => {
  const { d, grid } = PIXEL_ICONS[name];
  const size = grid * cell;
  const lines = Array.from({ length: grid + 1 }, (_, i) => i);

  return (
    <svg
      height={size}
      shapeRendering="crispEdges"
      viewBox={`0 0 ${grid} ${grid}`}
      width={size}
    >
      <rect fill="var(--color-overlay, #f4f4f5)" height={grid} width={grid} />
      <path d={d} fill="currentColor" />
      {lines.map((i) => (
        <g
          key={i}
          stroke="currentColor"
          strokeOpacity={0.12}
          strokeWidth={0.04}
        >
          <line x1={i} x2={i} y1={0} y2={grid} />
          <line x1={0} x2={grid} y1={i} y2={i} />
        </g>
      ))}
    </svg>
  );
};

const Actual = ({ name, pixel }: { name: Name; pixel: number }) => {
  const { d, grid } = PIXEL_ICONS[name];
  return (
    <svg
      height={grid * pixel}
      shapeRendering="crispEdges"
      viewBox={`0 0 ${grid} ${grid}`}
      width={grid * pixel}
    >
      <path d={d} fill="currentColor" />
    </svg>
  );
};

const Sheet = (): ReactElement => {
  const names = Object.keys(PIXEL_ICONS) as Name[];
  const cell = 6;

  return (
    <div
      style={{
        display: "grid",
        gap: 24,
        gridTemplateColumns: `repeat(auto-fill, minmax(${24 * cell + 24}px, 1fr))`,
        padding: 24,
        fontFamily: "var(--font-mono, monospace)",
        fontSize: 12,
        color: "var(--color-text, #18181b)",
        background: "var(--color-bg, #fff)",
      }}
    >
      {names.map((name) => (
        <figure key={name} style={{ margin: 0, display: "grid", gap: 8 }}>
          <Enlarged cell={cell} name={name} />
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Actual name={name} pixel={1} />
            <figcaption>{name}</figcaption>
          </div>
        </figure>
      ))}
    </div>
  );
};

const meta: Meta<typeof Sheet> = {
  title: "Design/Pixel icons",
  component: Sheet,
  parameters: { layout: "fullscreen" },
};

export default meta;

type Story = StoryObj<typeof Sheet>;

export const AllIcons: Story = {};

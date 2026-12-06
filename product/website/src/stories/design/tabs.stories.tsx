import { useState } from "react";
import type { ReactElement } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Pills, Tabs } from "../../components/design";
import type { ThemeId } from "../../theme";
import { DesignFrame } from "./DesignFrame";

const Example = ({
  caption,
  options,
  quiet,
}: {
  caption: string;
  options: string[];
  quiet?: boolean;
}): ReactElement => {
  const [value, setValue] = useState(options[0]);
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <span className="gr-label">{caption}</span>
      <div>
        <Tabs
          label={caption}
          onChange={setValue}
          options={options}
          quiet={quiet}
          value={value}
        />
      </div>
    </div>
  );
};

const PillsExample = ({ compact }: { compact?: boolean }): ReactElement => {
  const options = compact
    ? [{ label: "OpenAI SDK" }, { label: "Anthropic SDK" }]
    : [
        { label: "All", count: 10 },
        { label: "Reinforcement Learning", count: 7 },
        { label: "Distillation", count: 3 },
      ];
  const [value, setValue] = useState(options[0].label);
  const caption = compact
    ? "Pills, compact — a choice in a code window's bar"
    : "Pills — the paper library's filter";
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <span className="gr-label">{caption}</span>
      <div>
        <Pills
          compact={compact}
          label={caption}
          onChange={setValue}
          options={options}
          value={value}
        />
      </div>
    </div>
  );
};

const Sheet = ({ theme }: { theme: ThemeId }): ReactElement => (
  <DesignFrame theme={theme}>
    <Example
      caption="Quiet — code languages, model variants, post filters"
      options={["Python", "TypeScript", "CLI"]}
      quiet
    />
    <Example
      caption="Quiet, uneven labels — the rule measures each one"
      options={["K3.1 Pro", "Cyber", "Async 1-step overlap"]}
      quiet
    />
    <Example
      caption="Segmented — a select below the wide tier"
      options={["OpenAI SDK", "Anthropic SDK"]}
    />
    <PillsExample />
    <PillsExample compact />
  </DesignFrame>
);

const meta: Meta<typeof Sheet> = {
  title: "Design/Tabs",
  component: Sheet,
  parameters: { layout: "fullscreen" },
  render: (_args, { globals }) => (
    <Sheet theme={(globals.theme as ThemeId | undefined) ?? "taupe"} />
  ),
};

export default meta;

type Story = StoryObj<typeof Sheet>;

export const AllTabs: Story = {};

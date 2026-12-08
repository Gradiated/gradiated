import { useState } from "react";
import type { ReactElement } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { CodeBlock, CodeWindow } from "../../components/design";
import type { ThemeId } from "../../theme";
import { DesignFrame } from "./DesignFrame";

const SAMPLES = [
  {
    label: "Python",
    filename: "train.py",
    language: "python" as const,
    code: `from grad import Grad
from grad.recipes import GRPORecipe

client = Grad()
run = client.runs.create(recipe=GRPORecipe(group_size=8))
print(run.id)`,
  },
  {
    label: "TypeScript",
    filename: "train.ts",
    language: "typescript" as const,
    code: `import { Grad } from "@gradiated/grad";

const client = new Grad();
const run = await client.runs.create({ recipe: "grpo", groupSize: 8 });
console.log(run.id);`,
  },
  {
    label: "CLI",
    filename: "terminal",
    language: "bash" as const,
    code: `grad runs create --recipe grpo --group-size 8`,
  },
];

/** Tabs, file name, Copy and line numbers — the paper page's sample. */
const Tabbed = ({ lineNumbers }: { lineNumbers: boolean }): ReactElement => {
  const [current, setCurrent] = useState(SAMPLES[0].label);
  const active = SAMPLES.find((sample) => sample.label === current)!;
  return (
    <CodeWindow
      copyText={active.code}
      filename={active.filename}
      label="Implementation language"
      lineNumbers={lineNumbers}
      onChange={setCurrent}
      tabs={SAMPLES.map((sample) => sample.label)}
      value={current}
    >
      <CodeBlock
        code={active.code}
        copyable={false}
        language={active.language}
      />
    </CodeWindow>
  );
};

/** Two choices: language as tabs, request format as pills beside Copy. */
const WithPills = (): ReactElement => {
  const [language, setLanguage] = useState("Python");
  const [sdk, setSdk] = useState("OpenAI SDK");
  const code = `# ${language}, ${sdk}\nclient = OpenAI(base_url="https://api.gradiated.com")`;
  return (
    <CodeWindow
      copyText={code}
      label="Code examples"
      onChange={setLanguage}
      pills={{
        label: "Request format",
        onChange: setSdk,
        options: ["OpenAI SDK", "Anthropic SDK"],
        value: sdk,
      }}
      tabs={["Python", "Node", "cURL"]}
      value={language}
    >
      <CodeBlock code={code} copyable={false} language="python" />
    </CodeWindow>
  );
};

/** One sample with no choice to make: the bar names it instead. */
const Single = (): ReactElement => (
  <CodeWindow caption="Bash" copyText={SAMPLES[2].code}>
    <CodeBlock code={SAMPLES[2].code} copyable={false} language="bash" />
  </CodeWindow>
);

const LANGUAGES = ["Python", "TypeScript", "Go", "Rust", "CLI"];

/** Five languages, at a width where they fit and one where they do not: the
 *  narrow window folds them into a select styled like the form fields. */
const Languages = ({ width }: { width?: number }): ReactElement => {
  const [current, setCurrent] = useState(LANGUAGES[0]);
  const code = `# ${current} sample`;

  return (
    <div style={{ maxWidth: width }}>
      <CodeWindow
        copyText={code}
        label="Implementation language"
        onChange={setCurrent}
        tabs={LANGUAGES}
        value={current}
      >
        <CodeBlock code={code} copyable={false} language="bash" />
      </CodeWindow>
    </div>
  );
};

const Sheet = ({ theme }: { theme: ThemeId }): ReactElement => (
  <DesignFrame theme={theme}>
    <Tabbed lineNumbers />
    <Tabbed lineNumbers={false} />
    <WithPills />
    <Single />
  </DesignFrame>
);

const meta: Meta<typeof Sheet> = {
  title: "Design/Code window",
  component: Sheet,
  parameters: { layout: "fullscreen" },
  render: (_args, { globals }) => (
    <Sheet theme={(globals.theme as ThemeId | undefined) ?? "taupe"} />
  ),
};

export default meta;

type Story = StoryObj<typeof Sheet>;

export const CodeWindows: Story = {};

/** The language tabs at full width, and folded into a select when narrow. */
export const NarrowLanguages: Story = {
  render: (_args, { globals }) => (
    <DesignFrame theme={(globals.theme as ThemeId | undefined) ?? "taupe"}>
      <Languages />
      <Languages width={320} />
    </DesignFrame>
  ),
};

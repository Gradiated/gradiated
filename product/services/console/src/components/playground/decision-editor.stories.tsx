import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { DecisionEditor } from "@/components/playground/decision-editor";
import {
  draftProblems,
  exampleDraft,
  newQuestion,
  routerDraft,
  type DecisionDraft,
} from "@/lib/decision";

const Editor = ({
  initial,
  candidates,
  showProblems = false,
}: {
  initial: DecisionDraft;
  candidates?: string[];
  showProblems?: boolean;
}) => {
  const [draft, setDraft] = useState(initial);
  const problems = showProblems
    ? draftProblems(draft, { router: candidates !== undefined })
    : { questions: {} };

  return (
    <div className="mx-auto max-w-xl p-8">
      <DecisionEditor
        draft={draft}
        problems={problems}
        candidates={candidates}
        onChange={setDraft}
        onRun={() => undefined}
      />
    </div>
  );
};

const meta = {
  title: "Pages/Playground/Blocks/Decision editor",
  component: Editor,
} satisfies Meta<typeof Editor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Example: Story = { args: { initial: exampleDraft() } };
export const Problems: Story = {
  args: {
    showProblems: true,
    initial: {
      state: "",
      questions: [
        newQuestion({ name: "category" }),
        newQuestion({ name: "category", type: "score", levels: [""] }),
      ],
    },
  },
};
const CANDIDATES = [
  "openai/gpt-4.1-mini",
  "z-ai/glm-5.3-flash",
  "anthropic/claude-opus-4-7",
];

export const Router: Story = {
  args: { initial: routerDraft(CANDIDATES), candidates: CANDIDATES },
};
export const RouterTextState: Story = {
  args: {
    showProblems: true,
    initial: { ...routerDraft(CANDIDATES), state: "Merge these intervals." },
    candidates: CANDIDATES,
  },
};

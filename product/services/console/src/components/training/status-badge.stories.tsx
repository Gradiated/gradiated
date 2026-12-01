import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  EVAL_STATUS,
  RUN_STATUS,
  SNAPSHOT_STATUS,
  TRAINER_OP_STATUS,
  TRAINER_STATUS,
} from "@/lib/grad/labels";
import type {
  EvalStatus,
  RunStatus,
  SnapshotStatus,
  TrainerOpStatus,
  TrainerStatus,
} from "@/lib/grad/types";
import { State, States } from "@/stories/states";
import {
  EvalStatusBadge,
  RunStatusBadge,
  SnapshotStatusBadge,
  TrainerOpStatusBadge,
  TrainerStatusBadge,
} from "./status-badge";

const meta = {
  title: "Components/Training/Status badge",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const RunStatuses: Story = {
  render: () => (
    <States>
      {(Object.keys(RUN_STATUS) as RunStatus[]).map((status) => (
        <State key={status} label={status}>
          <RunStatusBadge status={status} />
        </State>
      ))}
    </States>
  ),
};

export const EvalStatuses: Story = {
  render: () => (
    <States>
      {(Object.keys(EVAL_STATUS) as EvalStatus[]).map((status) => (
        <State key={status} label={status}>
          <EvalStatusBadge status={status} />
        </State>
      ))}
    </States>
  ),
};

export const TrainerStatuses: Story = {
  render: () => (
    <States>
      {(Object.keys(TRAINER_STATUS) as TrainerStatus[]).map((status) => (
        <State key={status} label={status}>
          <TrainerStatusBadge status={status} />
        </State>
      ))}
      {(Object.keys(TRAINER_OP_STATUS) as TrainerOpStatus[]).map((status) => (
        <State key={`op-${status}`} label={`op: ${status}`}>
          <TrainerOpStatusBadge status={status} />
        </State>
      ))}
      {(Object.keys(SNAPSHOT_STATUS) as SnapshotStatus[]).map((status) => (
        <State key={`snap-${status}`} label={`snapshot: ${status}`}>
          <SnapshotStatusBadge status={status} />
        </State>
      ))}
    </States>
  ),
};

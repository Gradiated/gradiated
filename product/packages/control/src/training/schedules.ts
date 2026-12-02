import {
  ScheduleAlreadyRunning,
  ScheduleNotFoundError,
  ScheduleOverlapPolicy,
  TRAINING_TASK_QUEUE,
  TRAINING_TASK_WORKFLOW,
  type Client,
  type ScheduleUpdateOptions,
} from "@gradiated/temporal";

const SCHEDULE_PREFIX = "training-task-";

export const trainingScheduleId = (taskId: string) =>
  `${SCHEDULE_PREFIX}${taskId}`;

// With old-stack runs disabled, every per-task training schedule goes. Returns
// how many were deleted, so a clean namespace costs one list call per sweep.
export const deleteTrainingSchedules = async (
  client: Pick<Client, "schedule">,
) => {
  const ids: string[] = [];
  for await (const schedule of client.schedule.list())
    if (schedule.scheduleId.startsWith(SCHEDULE_PREFIX))
      ids.push(schedule.scheduleId);

  for (const id of ids) {
    try {
      await client.schedule.getHandle(id).delete();
    } catch (error) {
      if (!(error instanceof ScheduleNotFoundError)) throw error;
    }
  }
  return ids.length;
};

export const updateTrainingSchedule = async (
  client: Client,
  taskId: string,
  cron: string | null,
  workflowType = TRAINING_TASK_WORKFLOW,
) => {
  const handle = client.schedule.getHandle(trainingScheduleId(taskId));
  if (!cron) {
    try {
      await handle.delete();
    } catch (error) {
      if (!(error instanceof ScheduleNotFoundError)) throw error;
    }
    return;
  }

  const schedule = {
    spec: { cronExpressions: [cron], timezone: "UTC" },
    action: {
      type: "startWorkflow",
      workflowType,
      taskQueue: TRAINING_TASK_QUEUE,
      args: [taskId],
      workflowExecutionTimeout: "24 hours",
    },
    policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: "1 hour" },
    state: { paused: false },
  } satisfies ScheduleUpdateOptions;

  try {
    await handle.update(() => schedule);
    return;
  } catch (error) {
    if (!(error instanceof ScheduleNotFoundError)) throw error;
  }

  try {
    await client.schedule.create({
      scheduleId: handle.scheduleId,
      ...schedule,
    });
  } catch (error) {
    if (!(error instanceof ScheduleAlreadyRunning)) throw error;

    await handle.update(() => schedule);
  }
};

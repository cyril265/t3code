import { ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { expect, it } from "vite-plus/test";

import { scheduleFromDraft, taskToDraft } from "./scheduledTasksSettings.logic";

const legacyTask: ScheduledTask = {
  id: ScheduledTaskId.make("legacy-task"),
  title: "Review issues",
  prompt: "Review open issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId: ProjectId.make("project"),
  threadId: null,
  sendMode: "queue",
  workspaceStrategy: { type: "worktree", baseRef: "release" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

it("round-trips a cron expression", () => {
  const draft = taskToDraft({
    ...legacyTask,
    schedule: { type: "cron", expression: "30 8 1 * *" },
  });
  expect(scheduleFromDraft({ ...draft, cronExpression: " */15 * * * * " })).toEqual({
    type: "cron",
    expression: "*/15 * * * *",
  });
  expect(scheduleFromDraft(draft)).toEqual({ type: "cron", expression: "30 8 1 * *" });
});

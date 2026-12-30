import { describe, expect, it } from "vite-plus/test";

import {
  createDraft,
  hasScheduledTaskDraftChanges,
  scheduleDraftForTask,
  scheduleFromDraft,
} from "./scheduledTaskDraft";

describe("scheduleDraftForTask", () => {
  it("round-trips a cron expression and counts editing it as an unsaved change", () => {
    const schedule = scheduleDraftForTask({ schedule: { type: "cron", expression: "0 9 * * *" } });
    expect(scheduleFromDraft(schedule)).toEqual({ type: "cron", expression: "0 9 * * *" });
    const initial = { ...createDraft(null, null), schedule };
    const edited = { ...initial, schedule: { ...schedule, cronExpression: "0 10 * * *" } };
    expect(hasScheduledTaskDraftChanges(initial, edited)).toBe(true);
  });
});

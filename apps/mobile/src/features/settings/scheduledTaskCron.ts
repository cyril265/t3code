import { isCronExpression, type ScheduledTaskUpsertSchedule } from "@t3tools/contracts";

export function cronScheduleFromDraft(cronExpression: string): ScheduledTaskUpsertSchedule | null {
  return isCronExpression(cronExpression)
    ? { type: "cron", expression: cronExpression.trim() }
    : null;
}

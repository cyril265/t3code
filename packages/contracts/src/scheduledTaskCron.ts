import * as Cron from "effect/Cron";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Five fields, no seconds, so a run is at most once a minute; it must also match some date. */
export function isCronExpression(value: string): boolean {
  if (value.trim().split(/\s+/).length !== 5) return false;
  const cron = Cron.parse(value);
  if (Result.isFailure(cron)) return false;
  try {
    Cron.next(cron.success, 0);
    return true;
  } catch {
    return false;
  }
}

export const ScheduledTaskCronSchedule = Schema.Struct({
  type: Schema.Literal("cron"),
  expression: TrimmedNonEmptyString.check(
    Schema.makeFilter(
      (value) => isCronExpression(value) || "Expected a five-field cron expression.",
    ),
  ).annotate({
    description: "Minute hour day month weekday, server local time. Such as 0 9 * * 1-5.",
  }),
});

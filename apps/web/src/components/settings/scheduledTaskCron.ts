/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import { isCronExpression } from "@t3tools/contracts/scheduledTask";

export const DEFAULT_CRON_EXPRESSION = "0 9 * * 1-5";

export const CRON_UNAVAILABLE = {
  title: "Cron is not available here",
  description:
    "This environment runs an older T3 Code. Update it to use a cron schedule, or pick another schedule.",
};

export function cronScheduleLabel(expression: string): string {
  return `Cron ${expression}`;
}

export function cronExpressionErrors(expression: string) {
  return isCronExpression(expression)
    ? []
    : [
        {
          title: "Invalid cron expression",
          description: "Use five fields: minute, hour, day of month, month, and weekday.",
        },
      ];
}

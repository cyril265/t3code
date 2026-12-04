import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";

export function nextCronRunAt(expression: string, from: DateTime.DateTime): DateTime.DateTime {
  const cron = Cron.parseUnsafe(expression, DateTime.isZoned(from) ? from.zone : undefined);
  return DateTime.makeUnsafe(Cron.next(cron, from));
}

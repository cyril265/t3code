/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Toggle } from "../ui/toggle-group";
import { DEFAULT_CRON_EXPRESSION } from "./scheduledTaskCron";

export function ScheduledTaskCronToggle() {
  return <Toggle value="cron">Cron</Toggle>;
}

export function ScheduledTaskCronField(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Label htmlFor="scheduled-task-cron">Cron</Label>
        <Input
          id="scheduled-task-cron"
          nativeInput
          className="w-56"
          spellCheck={false}
          placeholder={DEFAULT_CRON_EXPRESSION}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Minute, hour, day of month, month, weekday, in the environment's time zone.
      </p>
    </div>
  );
}

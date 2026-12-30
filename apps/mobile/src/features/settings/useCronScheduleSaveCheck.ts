import type { ScheduledTaskUpsertSchedule } from "@t3tools/contracts/scheduledTask";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";

export function useCronScheduleSaveCheck() {
  const gt = useGT();
  return (offersCron: boolean, schedule: ScheduledTaskUpsertSchedule | null): boolean => {
    if (!offersCron) {
      Dialog.alert(
        gt`Cron is not available here`,
        gt`This environment runs an older ${{ product: "T3 Code" }}. Update it to use a cron schedule, or pick another schedule.`,
      );
      return false;
    }
    if (schedule === null) {
      Dialog.alert(
        gt`Invalid cron expression`,
        gt`Use five fields: minute, hour, day of month, month, and weekday.`,
      );
      return false;
    }
    return true;
  };
}

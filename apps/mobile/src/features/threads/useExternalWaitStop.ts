import { withExternalWaitStop } from "@t3tools/client-runtime/state/external-waits";

import { externalWaits } from "../../state/externalWaits";
import { useAtomCommand } from "../../state/use-atom-command";

type ExternalWaitStopTarget = Parameters<(typeof externalWaits.stop)["run"]>[1];

export function useExternalWaitStop<Target extends ExternalWaitStopTarget, Interrupted>(
  tasks: Parameters<typeof withExternalWaitStop>[0],
  interrupt: (target: Target) => Promise<Interrupted>,
) {
  return withExternalWaitStop(
    tasks,
    useAtomCommand(externalWaits.stop, { reportFailure: false }),
    interrupt,
  );
}

import { createExternalWaitAtoms } from "@t3tools/client-runtime/state/external-waits";

import { connectionAtomRuntime } from "../connection/runtime";

export const externalWaits = createExternalWaitAtoms(connectionAtomRuntime);

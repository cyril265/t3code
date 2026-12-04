import { EXTERNAL_WAIT_WS_METHODS, type ExternalWaitStopInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ExternalWaits from "./ExternalWaits.ts";

export const EXTERNAL_WAIT_RPC_AGGREGATES = {
  [EXTERNAL_WAIT_WS_METHODS.subscribe]: "externalWaits",
  [EXTERNAL_WAIT_WS_METHODS.stop]: "externalWaits",
} as const;

export const externalWaitRpcHandlers = Effect.gen(function* () {
  const externalWaits = yield* ExternalWaits.ExternalWaits;
  return {
    [EXTERNAL_WAIT_WS_METHODS.subscribe]: () => externalWaits.subscribe(),
    [EXTERNAL_WAIT_WS_METHODS.stop]: (input: ExternalWaitStopInput) =>
      externalWaits.stop(input.threadId).pipe(Effect.as({})),
  };
});

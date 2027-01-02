import {
  EXTERNAL_WAIT_WS_METHODS,
  type ExternalWaitStopInput,
} from "@t3tools/contracts/externalWait";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ExternalWaits from "./ExternalWaits.ts";

export const EXTERNAL_WAIT_RPC_AGGREGATES = {
  [EXTERNAL_WAIT_WS_METHODS.subscribe]: "externalWaits",
  [EXTERNAL_WAIT_WS_METHODS.stop]: "externalWaits",
} as const;

export const externalWaitRpcHandlers = Effect.gen(function* () {
  const externalWaits = Option.getOrUndefined(
    yield* Effect.serviceOption(ExternalWaits.ExternalWaits),
  );
  return {
    [EXTERNAL_WAIT_WS_METHODS.subscribe]: () =>
      externalWaits?.subscribe() ?? Stream.succeed({ waits: [] }),
    [EXTERNAL_WAIT_WS_METHODS.stop]: (input: ExternalWaitStopInput) =>
      (externalWaits?.stop(input.threadId) ?? Effect.void).pipe(Effect.as({})),
  };
});

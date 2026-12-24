import { latestProviderTurn } from "@t3tools/client-runtime/state/context-window";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import type { ThreadDetailsIdleInput } from "./ThreadDetailsIdle";

export function threadDetailsIdleInput(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns"> | null,
  providerThread: Pick<OrchestrationV2ProviderThread, "id"> | null | undefined,
  working: boolean,
): ThreadDetailsIdleInput {
  const latestTurn = latestProviderTurn(projection?.providerTurns ?? [], providerThread);
  return {
    idleSince:
      working || latestTurn?.completedAt == null
        ? null
        : DateTime.toEpochMillis(latestTurn.completedAt),
    working,
    latestTokenUsage: latestTurn?.tokenUsage ?? null,
  };
}

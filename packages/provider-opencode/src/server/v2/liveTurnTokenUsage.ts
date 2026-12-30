import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import * as DateTime from "effect/DateTime";

export const withLiveUsage = (
  providerTurn: OrchestrationV2ProviderTurn,
  usage: TurnTokenUsage,
  now: DateTime.Utc,
): OrchestrationV2ProviderTurn => ({
  ...providerTurn,
  turnTokenUsage: {
    ...usage,
    ...(providerTurn.startedAt === null
      ? {}
      : {
          elapsedMs: Math.max(
            0,
            DateTime.toEpochMillis(now) - DateTime.toEpochMillis(providerTurn.startedAt),
          ),
        }),
  },
});

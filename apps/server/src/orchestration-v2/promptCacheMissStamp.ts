import type { ProviderThreadId, ProviderTurnId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as UsageService from "../usage/UsageService.ts";
import type * as ProjectionStore from "./ProjectionStore.ts";
import {
  addPromptCacheMiss,
  promptCacheMiss,
  promptCacheMissCostUsd,
  promptCacheSample,
  type PromptCacheMiss,
  type PromptCacheSample,
} from "./promptCacheMiss.ts";

// Drivers whose usage counters follow the cache-miss rule's meaning; others report no miss.
const PROMPT_CACHE_MISS_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex", "pi"]);

export const makePromptCacheMissStamp = Effect.fnUntraced(function* (
  projections: ProjectionStore.ProjectionStoreV2["Service"],
) {
  // Optional for runtimes without pricing (tests, replay harness); misses then carry no cost.
  const usage = yield* Effect.serviceOption(UsageService.UsageService);
  const promptCaches = new Map<
    ProviderThreadId,
    {
      sample: PromptCacheSample | undefined;
      turnId: ProviderTurnId | undefined;
      miss: PromptCacheMiss | undefined;
    }
  >();

  /** After a restart, the provider thread's latest stored usage is the baseline. */
  const seedPromptCache = Effect.fn("ProviderEventIngestor.seedPromptCache")(function* (
    threadId: ThreadId,
    providerThreadId: ProviderThreadId,
  ) {
    const records = yield* projections
      .getThreadRecords(threadId, ["providerTurns"], {
        providerTurnThreadIds: [providerThreadId],
        latestProviderTurnUsageOnly: true,
      })
      .pipe(Effect.option);
    const turn = Option.getOrUndefined(records)?.providerTurns[0];
    return {
      sample:
        turn?.tokenUsage === undefined
          ? undefined
          : (promptCacheSample(turn.tokenUsage, turn.model) ?? undefined),
      turnId: turn?.id,
      miss: turn?.tokenUsage?.cacheMiss,
    };
  });

  /* Runs for each usage sample; the enclosing normalize owns the span. */
  const withPromptCacheMiss = Effect.fnUntraced(function* (
    threadId: ThreadId,
    providerTurn: OrchestrationV2ProviderTurn,
  ) {
    const tokenUsage = providerTurn.tokenUsage;
    if (tokenUsage === undefined) return providerTurn;
    let state = promptCaches.get(providerTurn.providerThreadId);
    if (state === undefined) {
      const seeded = yield* seedPromptCache(threadId, providerTurn.providerThreadId);
      state = promptCaches.get(providerTurn.providerThreadId) ?? seeded;
      promptCaches.set(providerTurn.providerThreadId, state);
      if (promptCaches.size > 4096) {
        const oldest = promptCaches.keys().next().value;
        if (oldest !== undefined) promptCaches.delete(oldest);
      }
    }
    const newTurn = state.turnId !== providerTurn.id;
    if (newTurn) {
      state.turnId = providerTurn.id;
      state.miss = undefined;
    }
    const sample = promptCacheSample(tokenUsage, providerTurn.model);
    if (sample !== null) {
      // Codex and older Pi report usage after the response, so a turn's first request began at its start.
      const startedAt =
        newTurn && providerTurn.startedAt !== null
          ? DateTime.formatIso(providerTurn.startedAt)
          : undefined;
      const requested =
        startedAt !== undefined && Date.parse(startedAt) < Date.parse(sample.updatedAt)
          ? { ...sample, updatedAt: startedAt }
          : sample;
      const miss = state.sample === undefined ? null : promptCacheMiss(state.sample, requested);
      state.sample = sample;
      if (miss !== null) {
        const rates =
          sample.model === undefined || Option.isNone(usage)
            ? null
            : yield* usage.value.cachedTokenRates(sample.model);
        const costUsd =
          rates === null
            ? undefined
            : promptCacheMissCostUsd(miss.tokens, sample.cacheWriteTokens, rates);
        state.miss = addPromptCacheMiss(state.miss, {
          ...miss,
          ...(costUsd === undefined ? {} : { costUsd }),
        });
      }
    }
    return state.miss === undefined
      ? providerTurn
      : { ...providerTurn, tokenUsage: { ...tokenUsage, cacheMiss: state.miss } };
  });

  return (
    event: {
      readonly driver: string;
      readonly threadId?: ThreadId | undefined;
      readonly providerTurn: OrchestrationV2ProviderTurn;
    },
    threadId: ThreadId,
  ) =>
    PROMPT_CACHE_MISS_DRIVERS.has(event.driver)
      ? withPromptCacheMiss(event.threadId ?? threadId, event.providerTurn)
      : Effect.succeed(event.providerTurn);
});

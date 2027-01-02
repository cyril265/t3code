import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import * as DateTime from "effect/DateTime";

import { formatCodexTurnTokenUsage, type CodexTurnTokenUsageState } from "./CodexTurnTokenUsage.ts";

export function turnElapsedMs(startedAt: DateTime.Utc, now: DateTime.Utc): number {
  return Math.max(0, DateTime.toEpochMillis(now) - DateTime.toEpochMillis(startedAt));
}

export function readCodexTurnTokenUsage(
  state: CodexTurnTokenUsageState,
  turnId: string,
): TurnTokenUsage {
  return formatCodexTurnTokenUsage(state.byTurnId.get(turnId), false);
}

interface ClaudeLiveOutput {
  readonly streamUsage: { readonly messageId: string } | null;
  readonly outputTokensByMessage: Map<string, number>;
}

export function addClaudeOutputTokens(
  context: ClaudeLiveOutput,
  usage: { readonly output_tokens?: number | null | undefined } | number,
  tokenCount: (value: unknown) => number | undefined,
): boolean {
  if (typeof usage === "number" || context.streamUsage === null) return false;
  const messageId = context.streamUsage.messageId;
  const previous = context.outputTokensByMessage.get(messageId) ?? 0;
  const outputTokens = tokenCount(usage.output_tokens);
  if (outputTokens === undefined) return false;
  const next = Math.max(previous, outputTokens);
  context.outputTokensByMessage.set(messageId, next);
  return next > previous;
}

export function claudeRunningTurnUsage<
  Usage extends { readonly usedTokens: number; readonly inputTokens?: number },
>(
  context: ClaudeLiveOutput & {
    readonly startedAt: DateTime.Utc;
    readonly subagentsByTaskId: ReadonlyMap<string, unknown>;
    readonly subagentsByToolUseId: ReadonlyMap<string, unknown>;
  },
  tokenUsage: Usage,
  now: DateTime.Utc,
) {
  return {
    ...(tokenUsage.inputTokens === undefined || tokenUsage.inputTokens > 0 ? { tokenUsage } : {}),
    ...(context.outputTokensByMessage.size === 0
      ? {}
      : {
          turnTokenUsage: {
            usageScope: "main_agent" as const,
            usageStatus: "partial" as const,
            outputTokens: [...context.outputTokensByMessage.values()].reduce(
              (sum, count) => sum + count,
              0,
            ),
            elapsedMs: turnElapsedMs(context.startedAt, now),
            hasSubagents:
              context.subagentsByTaskId.size > 0 || context.subagentsByToolUseId.size > 0,
          },
        }),
  };
}

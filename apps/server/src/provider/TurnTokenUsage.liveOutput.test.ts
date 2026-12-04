import { describe, expect, it } from "vite-plus/test";
import {
  accumulateCodexTurnTokenUsage,
  completeCodexTurnTokenUsage,
  makeCodexTurnTokenUsageState,
} from "./CodexTurnTokenUsage.ts";
import { readCodexTurnTokenUsage } from "./liveTurnTokenUsage.ts";

const breakdown = (input: number, cached: number, output: number) => ({
  totalTokens: input + output,
  inputTokens: input,
  cachedInputTokens: cached,
  outputTokens: output,
  reasoningOutputTokens: 0,
});
const update = (total: ReturnType<typeof breakdown>, last = total) => ({
  total,
  last,
  modelContextWindow: 200_000,
});

describe("live native turn usage", () => {
  it("reads a running Codex turn's usage without ending it", () => {
    const state = makeCodexTurnTokenUsageState();
    state.activeTurnId = "turn";
    const first = update(breakdown(1010, 505, 102), breakdown(10, 5, 2));
    accumulateCodexTurnTokenUsage(state, "turn", first);
    accumulateCodexTurnTokenUsage(state, "turn", first);
    expect(readCodexTurnTokenUsage(state, "turn")).toMatchObject({
      usageStatus: "partial",
      outputTokens: 2,
    });
    accumulateCodexTurnTokenUsage(
      state,
      "turn",
      update(breakdown(1030, 515, 108), breakdown(20, 10, 6)),
    );
    expect(readCodexTurnTokenUsage(state, "turn")).toMatchObject({
      usageStatus: "partial",
      outputTokens: 8,
    });
    expect(completeCodexTurnTokenUsage(state, "turn", true)).toMatchObject({
      usageStatus: "complete",
      inputTokens: 30,
      cachedInputTokens: 15,
      outputTokens: 8,
    });
  });
});

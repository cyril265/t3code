import { describe, expect, it } from "vite-plus/test";
import { ProviderThreadId } from "@t3tools/contracts/baseSchemas";
import { latestProviderTurn } from "@t3tools/client-runtime/state/context-window";

describe("latestProviderTurn", () => {
  it("is the active provider thread's newest turn, so an older turn's cache miss does not linger", () => {
    const active = ProviderThreadId.make("provider-thread:active");
    const other = ProviderThreadId.make("provider-thread:other");
    const turns = [
      { providerThreadId: active, ordinal: 1 },
      { providerThreadId: other, ordinal: 5 },
      { providerThreadId: active, ordinal: 2 },
    ];
    expect(latestProviderTurn(turns, { id: active })).toBe(turns[2]);
  });
});

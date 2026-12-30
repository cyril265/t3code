import { piRecordString as recordString } from "./rpc.ts";

// Two requests can share a total, so only identical counters are a repeated sample.
export const piLiveUsageKey = (
  usedTokens: number,
  counter: (key: string) => number | undefined,
): string =>
  [
    usedTokens,
    counter("input"),
    counter("cacheRead"),
    counter("cacheWrite"),
    counter("output"),
  ].join(":");

export const piMessageModel = (message: unknown): string | undefined => {
  const provider = recordString(message, "provider");
  const model = recordString(message, "model");
  return provider !== undefined && model !== undefined ? `${provider}/${model}` : undefined;
};

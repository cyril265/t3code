import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import { customEndpointLimitPool } from "./customEndpointLimitPool.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");

const window = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-03T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("custom endpoint limits", () => {
  const claude = ProviderDriverKind.make("claudeAgent");
  const instanceId = ProviderInstanceId.make("claudeAgent");
  const limits = (usedPercent: number, checkedAt = "2026-09-03T11:59:00.000Z") => ({
    checkedAt,
    windows: [{ ...window, usedPercent }],
  });
  const source = (
    id: string,
    endpoint: string,
    accounts: ReadonlyArray<{
      id: string;
      email: string;
      usedPercent: number | null;
      lastServedAt?: string;
    }>,
  ) => ({
    id: UsageLimitSourceId.make(id),
    kind: "cliproxy" as const,
    label: id,
    origin: new URL(endpoint).origin,
    endpoint,
    checkedAt: "2026-09-03T11:59:00.000Z",
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: claude,
      email: account.email,
      ...(account.lastServedAt ? { lastServedAt: account.lastServedAt } : {}),
      usageLimits:
        account.usedPercent === null
          ? {
              checkedAt: "2026-09-03T11:59:00.000Z",
              windows: [],
              unavailable: { reason: "probeFailed" as const },
            }
          : limits(account.usedPercent),
    })),
  });
  const proxy = source("proxy", "http://127.0.0.1:8317", [
    { id: "sg.json", email: "sg@example.com", usedPercent: 100 },
    { id: "kv.json", email: "kv@example.com", usedPercent: 2 },
  ]);
  const routed = (endpoint?: string) =>
    provider({
      instanceId,
      driver: claude,
      auth: { status: "authenticated", ...(endpoint ? { endpoint } : {}) },
      usageLimits: {
        checkedAt: "2026-09-03T11:59:00.000Z",
        windows: [],
        unavailable: { reason: "probeFailed" },
      },
    });
  const sessionLeft = (pool: ReturnType<typeof customEndpointLimitPool>) =>
    pool?.windows.map((pooled) => [pooled.remainingPercent, pooled.members.length]);

  it("pools the accounts of the source the instance is routed through", () => {
    const others = [
      source("port", "http://127.0.0.1:9000", [
        { id: "x.json", email: "x@example.com", usedPercent: 0 },
      ]),
    ];
    expect(
      sessionLeft(
        customEndpointLimitPool(
          instanceId,
          [routed("http://127.0.0.1:8317")],
          [proxy, ...others],
          now,
        ),
      ),
    ).toEqual([[49, 2]]);
    expect(
      customEndpointLimitPool(instanceId, [routed("https://gateway.example.com")], [proxy], now),
    ).toBeNull();
    expect(customEndpointLimitPool(instanceId, [routed()], [proxy], now)).toBeNull();
    const underPath = { ...proxy, endpoint: "http://127.0.0.1:8317/api" };
    expect(
      sessionLeft(
        customEndpointLimitPool(instanceId, [routed("http://127.0.0.1:8317")], [underPath], now),
      ),
    ).toEqual([[49, 2]]);
  });

  it("counts an account once and uses its freshest reading", () => {
    const repeated = { ...proxy, id: UsageLimitSourceId.make("again") };
    const native = (checkedAt: string) =>
      provider({
        instanceId: ProviderInstanceId.make("claude-sg"),
        driver: claude,
        auth: { status: "authenticated", email: "sg@example.com" },
        usageLimits: limits(20, checkedAt),
      });
    const pool = (checkedAt: string) =>
      sessionLeft(
        customEndpointLimitPool(
          instanceId,
          [routed("http://127.0.0.1:8317"), native(checkedAt)],
          [proxy, repeated],
          now,
        ),
      );
    expect(pool("2026-09-03T11:59:30.000Z")).toEqual([[89, 2]]);
    expect(pool("2026-09-03T11:58:00.000Z")).toEqual([[49, 2]]);
  });

  it("names the account the proxy last answered through, at its freshest reading", () => {
    const served = (accounts: Parameters<typeof source>[2], native: ServerProvider[] = []) =>
      customEndpointLimitPool(
        instanceId,
        [routed("http://127.0.0.1:8317"), ...native],
        [source("proxy", "http://127.0.0.1:8317", accounts)],
        now,
      )?.servedBy;
    const sg = { id: "sg.json", email: "sg@example.com", usedPercent: 100 };
    const kv = { id: "kv.json", email: "kv@example.com", usedPercent: 2 };
    const answered = served([
      { ...sg, lastServedAt: "2026-09-03T09:00:00.000Z" },
      { ...kv, lastServedAt: "2026-09-03T11:58:00.000Z" },
    ]);
    expect(answered?.account.email).toBe("kv@example.com");
    expect(answered?.at).toBe(Date.parse("2026-09-03T11:58:00.000Z"));
    const nativeKv = provider({
      instanceId: ProviderInstanceId.make("claude-kv"),
      driver: claude,
      auth: { status: "authenticated", email: "kv@example.com" },
      usageLimits: limits(40, "2026-09-03T11:59:30.000Z"),
    });
    expect(
      served([{ ...kv, lastServedAt: "2026-09-03T11:58:00.000Z" }], [nativeKv])?.account.limits
        .windows[0]?.usedPercent,
    ).toBe(40);
    expect(served([sg, kv])).toBeNull();
    expect(
      served([
        { ...sg, lastServedAt: "2026-09-03T11:58:00.000Z" },
        { ...kv, lastServedAt: "2026-09-03T11:58:00.000Z" },
      ]),
    ).toBeNull();
    // An account answered last but unreadable leaves the pool to speak for the proxy.
    expect(
      served([
        { ...sg, lastServedAt: "2026-09-03T09:00:00.000Z" },
        { ...kv, usedPercent: null, lastServedAt: "2026-09-03T11:58:00.000Z" },
      ]),
    ).toBeNull();
  });

  it("uses a native reading when the proxy cannot read that account", () => {
    const blind = source("proxy", "http://127.0.0.1:8317", [
      { id: "sg.json", email: "sg@example.com", usedPercent: null },
      { id: "kv.json", email: "kv@example.com", usedPercent: 0 },
    ]);
    const native = provider({
      instanceId: ProviderInstanceId.make("claude-sg"),
      driver: claude,
      auth: { status: "authenticated", email: "sg@example.com" },
      usageLimits: limits(100),
    });
    expect(
      sessionLeft(
        customEndpointLimitPool(
          instanceId,
          [routed("http://127.0.0.1:8317"), native],
          [blind],
          now,
        ),
      ),
    ).toEqual([[50, 2]]);
  });
});

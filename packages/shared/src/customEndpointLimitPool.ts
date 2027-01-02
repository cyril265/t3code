import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";

import {
  accountKeyResolver,
  collectLimitPools,
  hubAccountName,
  type LimitAccount,
  type LimitPool,
  limitsNotice,
  nativeReport,
  providersWithLimits,
} from "./usageLimits.ts";

const providerKeyResolver = (
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
) =>
  accountKeyResolver([
    ...providers.filter((provider) => provider.enabled).map(nativeReport),
    ...sources.flatMap((source) => source.accounts),
  ]);

function hubLimitAccount(
  source: UsageLimitSourceSnapshots[number],
  account: UsageLimitSourceSnapshots[number]["accounts"][number],
  sourceLabel: string,
  redeem: LimitAccount["redeem"],
): LimitAccount {
  return {
    key: `${source.id}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`,
    driver: account.driver,
    displayName: account.email ? null : hubAccountName(account),
    email: account.email,
    plan: account.plan,
    accentColor: undefined,
    environments: [],
    sourceLabel,
    redeem,
    limits: account.usageLimits,
  };
}

/**
 * Limits for an instance routed through a usage-limit source, such as Claude Code behind CLI Proxy.
 * `servedBy` is the account the source last relayed a response for, so the one in use now.
 */
export function customEndpointLimitPool(
  instanceId: ProviderInstanceId,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): (LimitPool & { readonly servedBy: { account: LimitAccount; at: number } | null }) | null {
  const selected = providers.find((provider) => provider.instanceId === instanceId);
  const endpoint = selected?.auth.endpoint;
  if (!selected || !endpoint) return null;
  const resolveKey = providerKeyResolver(providers, sources);
  const proxied = new Map<string, LimitAccount>();
  const offer = (key: string, account: LimitAccount, limits: ServerProviderUsageLimits) => {
    if (limitsNotice(limits) !== null) return;
    const previous = proxied.get(key);
    if (!previous || Date.parse(limits.checkedAt) > Date.parse(previous.limits.checkedAt)) {
      proxied.set(key, { ...account, limits });
    }
  };
  const routed = new Map<string, LimitAccount>();
  let served: { key: string | null; at: number } = { key: null, at: 0 };
  for (const source of sources) {
    if (source.origin !== endpoint) continue;
    for (const account of source.accounts) {
      if (account.driver !== selected.driver) continue;
      const hub = hubLimitAccount(source, account, source.label, null);
      const key = resolveKey(account) ?? hub.key;
      routed.set(key, hub);
      offer(key, hub, hub.limits);
      const servedAt = Date.parse(account.lastServedAt ?? "");
      if (servedAt > served.at) served = { key, at: servedAt };
      // Two accounts stamped in the same millisecond cannot say which one answered last.
      else if (servedAt === served.at && key !== served.key) served = { key: null, at: servedAt };
    }
  }
  // A login also signed in natively may have the only or a newer usable reading.
  for (const provider of providersWithLimits(providers)) {
    const key = resolveKey(nativeReport(provider));
    const account = key === null ? undefined : routed.get(key);
    if (key !== null && account && provider.usageLimits) offer(key, account, provider.usageLimits);
  }
  const pool = collectLimitPools([...proxied.values()], now)[0];
  if (!pool) return null;
  const servedAccount = served.key === null ? undefined : proxied.get(served.key);
  return { ...pool, servedBy: servedAccount ? { account: servedAccount, at: served.at } : null };
}

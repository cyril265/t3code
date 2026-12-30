/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { customEndpointLimitPool } from "@t3tools/shared/customEndpointLimitPool";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";

import { LimitItem, LimitLine } from "./ThreadDetailsLimitLine";
import type { ThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

export function ProxyAccountLine({
  resolved,
  providerInstanceId,
  providers,
  sources,
  now,
}: {
  readonly resolved: ThreadDetailsLimits | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly now: number;
}) {
  const pool =
    resolved?.kind === "pool" && providerInstanceId !== null
      ? customEndpointLimitPool(providerInstanceId, providers, sources, now)
      : null;
  const servedBy = pool?.servedBy;
  const shownServedBy =
    servedBy &&
    resolved?.kind === "pool" &&
    resolved.windows.some((window) =>
      window.members.some(
        ({ account }) =>
          account.key === servedBy.account.key || account.key.endsWith(`:${servedBy.account.key}`),
      ),
    )
      ? servedBy
      : null;
  return shownServedBy ? (
    <LimitLine>
      <ServedBy {...shownServedBy} now={now} />
    </LimitLine>
  ) : null;
}

function ServedBy({
  account,
  at,
  now,
}: {
  readonly account: LimitAccount;
  readonly at: number;
  readonly now: number;
}) {
  const name = account.email ?? account.displayName ?? "Proxy account";
  return (
    <LimitItem
      label={name}
      value={null}
      ariaLabel={`Account: ${name}`}
      tone={null}
      tooltip={
        <>
          <span className="text-foreground">
            {account.sourceLabel ?? "The proxy"} last answered through {name}
          </span>
          <span className="text-muted-foreground">
            {now - at < 60_000 ? "Just now" : `${formatDuration(now - at)} ago`}
          </span>
        </>
      }
    />
  );
}

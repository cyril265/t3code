/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import type { OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts/orchestrationV2";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { toneText } from "./ThreadDetailsLimitLine";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow } from "./ThreadDetailsUsage";

export interface ThreadDetailsIdleInput {
  /** When the thread's last provider turn ended; null while it works. */
  readonly idleSince: number | null;
  readonly working: boolean;
  /** The last provider turn's usage: its prompt cache expiry and the cache it re-billed. */
  readonly latestTokenUsage: OrchestrationV2ProviderTurnTokenUsage | null;
}

// Pi's bar for a miss worth showing.
const CACHE_MISS_MIN_TOKENS = 20_000;
const CACHE_MISS_MIN_COST_USD = 0.1;

type CacheMiss = NonNullable<OrchestrationV2ProviderTurnTokenUsage["cacheMiss"]>;

const formatIdle = (ms: number) => (ms < 60_000 ? "<1m" : formatDuration(ms));

export function ThreadDetailsIdleSection(input: ThreadDetailsIdleInput) {
  const gt = useGT();
  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt`Context window`}
      showHeading={false}
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <ThreadDetailsIdleRow {...input} />
      </div>
    </ThreadDetailsSection>
  );
}

export function ThreadDetailsIdleRow({
  idleSince,
  working,
  latestTokenUsage,
}: ThreadDetailsIdleInput) {
  const cacheMiss = latestTokenUsage?.cacheMiss;
  const shownMiss =
    cacheMiss !== undefined &&
    (cacheMiss.tokens >= CACHE_MISS_MIN_TOKENS ||
      (cacheMiss.costUsd ?? 0) >= CACHE_MISS_MIN_COST_USD)
      ? cacheMiss
      : null;
  return working || idleSince !== null ? (
    <IdleRow
      since={idleSince}
      promptCacheExpiresAt={latestTokenUsage?.promptCacheExpiresAt ?? null}
      miss={shownMiss}
    />
  ) : null;
}

/** Idle time on the right, so it never moves; the latest turn's cache miss sits in the bar column. */
function IdleRow({
  since,
  promptCacheExpiresAt,
  miss,
}: {
  /** Null while the agent works. */
  readonly since: number | null;
  readonly promptCacheExpiresAt: string | null;
  readonly miss: CacheMiss | null;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const formattingLocale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const idle = since === null ? "working" : formatIdle(now - since);
  const missTokens =
    miss === null ? null : formatContextWindowTokens(miss.tokens, formattingLocale);
  const missCost =
    miss?.costUsd !== undefined && miss.costUsd >= 0.01 ? `$${miss.costUsd.toFixed(2)}` : null;
  const missReason =
    miss === null
      ? ""
      : miss.modelChanged
        ? " after model switch"
        : miss.expected
          ? ` after ${formatIdle(miss.idleMs)} idle`
          : "";
  const detail =
    miss === null
      ? null
      : {
          text: `miss ${missTokens}${missCost === null ? "" : ` · ${missCost}`}`,
          tone: miss.expected ? null : ("warning" as const),
        };
  return (
    <UsageRow
      label="Idle"
      fill={null}
      tone={null}
      detail={
        detail === null ? null : (
          <span
            className={cn(
              "truncate font-medium tabular-nums",
              toneText(detail.tone, "text-muted-foreground"),
            )}
          >
            {detail.text}
          </span>
        )
      }
      value={idle}
      ariaValue={detail === null ? idle : `${detail.text}, ${idle}`}
      tooltip={
        <>
          <span className="text-foreground">{since === null ? "Working" : `Idle for ${idle}`}</span>
          {since !== null && promptCacheExpiresAt !== null ? (
            <span className="text-muted-foreground">
              Prompt cache {Date.parse(promptCacheExpiresAt) > now ? "expires" : "expired"} at{" "}
              {formatUpcomingTimestamp(promptCacheExpiresAt, timestampFormat, now)}
            </span>
          ) : null}
          {miss !== null ? (
            <span className="text-foreground">
              Cache miss{missReason}: {missTokens} tokens re-billed
              {missCost === null ? "" : ` (~${missCost})`}
            </span>
          ) : null}
        </>
      }
    />
  );
}

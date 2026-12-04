/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import { formatTurnTokenRate } from "@t3tools/client-runtime/state/turn-token-rate";
import { use } from "react";

import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

export function AssistantTokenRate({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const label = formatTurnTokenRate(support.providerTurn);
  if (label === null) return null;

  return (
    <SharedTooltipTrigger
      render={<span tabIndex={0} className="text-muted-foreground" />}
      label="Average output tokens per second over this provider turn, including reasoning, tool calls, and waits."
    >
      {label}
    </SharedTooltipTrigger>
  );
}

/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  formatLiveTurnTokenUsage,
  formatTurnTokenRate,
} from "@t3tools/client-runtime/state/turn-token-rate";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";

import { AppText as Text } from "../../components/ui/AppText";
import { environmentThreadDetails } from "../../state/threads";
import { useV2ItemSupport } from "../../state/v2-item-support";

export function AssistantTokenRate(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
}) {
  const support = useV2ItemSupport({
    environmentId: props.environmentId,
    sourceThreadId: props.projectedItem.sourceThreadId,
    sourceItemId: props.projectedItem.sourceItemId,
  });
  const label = formatTurnTokenRate(support.providerTurn);
  if (label === null) return null;

  return (
    <Text
      className="font-t3-medium text-xs tabular-nums text-foreground-secondary"
      accessibilityLabel={`${label}. Average output tokens per second over this provider turn, including reasoning, tool calls, and waits.`}
    >
      · {label}
    </Text>
  );
}

export function LiveTurnTokenUsage(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const turn = useAtomValue(
    environmentThreadDetails.activeTokenRateTurnAtom(
      scopeThreadRef(props.environmentId, props.threadId),
    ),
  );
  const label = formatLiveTurnTokenUsage(turn);
  if (label === null) return null;
  return (
    <Text
      className="px-1 py-1 font-t3-medium text-xs tabular-nums text-foreground-secondary"
      accessibilityLabel={`${label}. Output tokens reported so far, including reasoning. The average includes tool calls and waits.`}
    >
      {label}
    </Text>
  );
}

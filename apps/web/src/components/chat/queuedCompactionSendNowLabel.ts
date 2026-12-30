import type { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import { isCompactionCommandMessage } from "@t3tools/contracts/orchestrationV2";

export function queuedCompactionSendNowLabelProps(
  workflow: ReturnType<typeof deriveThreadQueueWorkflowState> | null,
  item: {
    readonly message: Parameters<typeof isCompactionCommandMessage>[0] | undefined;
    readonly serverIndex: number | null;
  },
  shortcutLabel: string | null | undefined,
): { readonly label?: string } {
  if (
    workflow?.canSendNow ||
    item.message === undefined ||
    !isCompactionCommandMessage(item.message)
  ) {
    return {};
  }
  // A queued compaction never stops a running one; it only moves first.
  const label = workflow?.promoteSkipsCompaction
    ? "Compact next"
    : "Stop the current turn and compact";
  return { label: item.serverIndex === 0 && shortcutLabel ? `${label} (${shortcutLabel})` : label };
}

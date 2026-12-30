import { MessageId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isCompactionCommandMessage,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2GoalCommand,
  type OrchestrationV2ProviderGoalStatus,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Ref from "effect/Ref";

import { goalCommandStopsActiveRun } from "./CommandPolicy.ts";
import type { PendingOrchestrationEffectV2 } from "./EffectOutbox.ts";
import { isAutomaticCompletionRun, queuedRunsInDeliveryOrder } from "./QueuedRunOrder.ts";

const RESUME_AFTER_COMPACTION_PROMPT =
  "Continue where you left off. Your last turn was stopped to compact context, so an action it started may or may not have taken effect.";

// Goal and compaction commands never join a running turn. Goal work changes and
// steered compactions stop the run and go first in the queue; the rest wait. A
// queued send only queues, and a run only finishing or in background work never stops.
export function queuedCommandStopsActiveRun(
  goalCommand: OrchestrationV2GoalCommand | null,
  deliveryIntent: "auto" | "steer" | "restart" | undefined,
  goalStatus: OrchestrationV2ProviderGoalStatus | null,
): boolean {
  return goalCommand === null
    ? deliveryIntent !== "auto"
    : goalCommandStopsActiveRun(goalCommand, goalStatus);
}

export function queuedCommandStopReason(goalCommand: OrchestrationV2GoalCommand | null): string {
  return goalCommand === null ? "Stopped to compact context" : "Stopped to apply /goal";
}

type QueuedCommand = Extract<
  OrchestrationV2Command,
  { readonly type: "message.dispatch" | "queued-message.promote-to-steer" }
>;
type DomainEvents = Ref.Ref<Array<OrchestrationV2DomainEvent>>;
type PendingEffects = Ref.Ref<Array<PendingOrchestrationEffectV2>>;

export interface QueuedCommandStop {
  readonly command: QueuedCommand;
  readonly events: DomainEvents;
  readonly effects: PendingEffects;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages" | "providerTurns">;
  readonly queuedRunId: RunId;
  readonly targetRunId: RunId | undefined;
  readonly now: DateTime.Utc;
}

export function makeQueueResumeAfterCompaction<E>(deps: {
  readonly getProjectionWithPendingEvents: (
    threadId: ThreadId,
    events: DomainEvents,
  ) => Effect.Effect<OrchestrationV2ThreadProjection, E>;
  readonly dispatchMessage: (
    command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
    events: DomainEvents,
    effects: PendingEffects,
  ) => Effect.Effect<unknown, E>;
  readonly emit: (
    events: DomainEvents,
    command: QueuedCommand,
  ) => (
    event: Omit<Extract<OrchestrationV2DomainEvent, { readonly type: "run.updated" }>, "id">,
  ) => Effect.Effect<unknown, E>;
  readonly hasLiveRun: (projection: Pick<OrchestrationV2ThreadProjection, "runs">) => boolean;
}): (input: QueuedCommandStop) => Effect.Effect<void, E> {
  const queueStoppedTurnResume = Effect.fn("Orchestrator.queueStoppedTurnResume")(function* (
    input: QueuedCommandStop,
    stoppedRun: OrchestrationV2Run,
  ) {
    const { command, events } = input;
    // A stop that settled the run at once would start the resume ahead of the compaction.
    if (!deps.hasLiveRun(yield* deps.getProjectionWithPendingEvents(command.threadId, events))) {
      return;
    }
    const messageId = MessageId.make(`resume-after-compaction:${stoppedRun.id}`);
    yield* deps.dispatchMessage(
      {
        type: "message.dispatch",
        commandId: command.commandId,
        threadId: command.threadId,
        messageId,
        text: RESUME_AFTER_COMPACTION_PROMPT,
        attachments: [],
        modelSelection: stoppedRun.modelSelection,
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      },
      events,
      input.effects,
    );
    const projection = yield* deps.getProjectionWithPendingEvents(command.threadId, events);
    const queued = queuedRunsInDeliveryOrder(projection).filter(
      (run) => run.id !== input.queuedRunId && !isAutomaticCompletionRun(projection, run),
    );
    const resume = queued.filter((run) => run.userMessageId === messageId);
    const ordered = [...resume, ...queued.filter((run) => run.userMessageId !== messageId)];
    for (const [index, run] of ordered.entries()) {
      const queuePosition = index + 2;
      if (run.queuePosition === queuePosition) continue;
      yield* deps.emit(
        events,
        command,
      )({
        type: "run.updated",
        threadId: command.threadId,
        runId: run.id,
        ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
        providerInstanceId: run.providerInstanceId,
        occurredAt: input.now,
        payload: { ...run, queuePosition },
      });
    }
  });
  // A compaction stopped real work, so a prompt behind it resumes that work.
  return (input) => {
    const { projection } = input;
    const queuedRun = projection.runs.find((run) => run.id === input.queuedRunId);
    const queuedMessage = projection.messages.find(
      (message) => message.id === queuedRun?.userMessageId,
    );
    const stoppedRun = projection.runs.find((run) => run.id === input.targetRunId);
    return queuedMessage !== undefined &&
      isCompactionCommandMessage(queuedMessage) &&
      stoppedRun !== undefined &&
      projection.providerTurns.some(
        (turn) => turn.runAttemptId === stoppedRun.activeAttemptId && turn.status === "running",
      )
      ? queueStoppedTurnResume(input, stoppedRun)
      : Effect.void;
  };
}

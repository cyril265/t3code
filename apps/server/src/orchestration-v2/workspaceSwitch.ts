import type { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as ProjectionStore from "./ProjectionStore.ts";
import type * as ProjectStore from "./ProjectStore.ts";

/** The provider stayed in its previous directory, so the thread's directory override is restored to match. */
export const WORKSPACE_CHANGE_FAILED_CODE = "workspace_change_failed";

type ProviderSession = OrchestrationV2ThreadProjection["providerSessions"][number];

export function sessionIdsDetachedByWorkspaceChange(
  commandType: string,
  sessions: ReadonlyArray<ProviderSession>,
): Array<ProviderSession["id"]> {
  return (
    commandType === "thread.metadata.update"
      ? sessions.filter(
          (session) => !session.capabilities.sessions.supportsWorkspaceSwitchInSession,
        )
      : sessions
  ).map((session) => session.id);
}

export const makeRestoreThreadDirectory = <
  Input extends { readonly threadId: ThreadId; readonly providerSessionId: ProviderSessionId },
  Event,
  E,
>(
  projections: ProjectionStore.ProjectionStoreV2["Service"],
  projects: ProjectStore.ProjectStoreV2["Service"] | undefined,
  makeDomainEvent: (
    input: Input,
    event: {
      readonly type: "thread.metadata-updated";
      readonly payload: OrchestrationV2ThreadProjection["thread"];
      readonly occurredAt: DateTime.Utc;
    },
  ) => Effect.Effect<Event, E>,
) => {
  /** A provider that refused a directory change stays where it was; point the thread back there so the next turn doesn't retry it. */
  const restoreThreadDirectory = Effect.fn("ProviderEventIngestor.restoreThreadDirectory")(
    function* (input: Input) {
      const { thread, providerSessions } = yield* projections.getThreadRecords(input.threadId, [
        "providerSessions",
      ]);
      const session = providerSessions.find((entry) => entry.id === input.providerSessionId);
      if (session === undefined) return [];
      const project =
        projects === undefined ? Option.none() : yield* projects.get(thread.projectId);
      const worktreePath = Option.exists(project, (entry) => entry.workspaceRoot === session.cwd)
        ? null
        : session.cwd;
      if (worktreePath === thread.worktreePath) return [];
      const now = yield* DateTime.now;
      return [
        yield* makeDomainEvent(input, {
          type: "thread.metadata-updated",
          payload: { ...thread, worktreePath, updatedAt: now },
          occurredAt: now,
        }),
      ];
    },
  );
  return (input: Input, failureCode: string | null | undefined) =>
    failureCode === WORKSPACE_CHANGE_FAILED_CODE
      ? restoreThreadDirectory(input)
      : Effect.succeed<ReadonlyArray<Event>>([]);
};

import type { CommandId, MessageId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import type {
  ChangeWorkingDirectoryMcpInput,
  ChangeWorkingDirectoryMcpResult,
  WorktreeMcpContinuationStatus,
  WorktreeMcpFailure,
} from "@t3tools/contracts/worktreeMcp";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type * as GitWorkflowService from "../git/GitWorkflowService.ts";
import type * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import type { McpInvocationScope, McpThreadInvocationScope } from "./McpInvocationContext.ts";

export const makeChangeWorkingDirectory = (deps: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly gitWorkflow: Pick<GitWorkflowService.GitWorkflowService["Service"], "localStatus">;
  readonly threadManagement: Pick<
    ThreadManagementService.ThreadManagementService["Service"],
    "dispatch"
  >;
  readonly failure: (code: WorktreeMcpFailure["code"], message: string) => WorktreeMcpFailure;
  readonly asOperationFailed: (
    prefix: string,
  ) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, WorktreeMcpFailure, R>;
  readonly requireCapability: (
    scope: McpInvocationScope,
  ) => Effect.Effect<void, WorktreeMcpFailure>;
  readonly requireThreadScope: (
    scope: McpInvocationScope,
  ) => Effect.Effect<McpThreadInvocationScope, WorktreeMcpFailure>;
  readonly loadThread: (
    scope: McpThreadInvocationScope,
  ) => Effect.Effect<{ readonly thread: OrchestrationV2AppThread }, WorktreeMcpFailure>;
  readonly loadProject: (
    scope: McpThreadInvocationScope,
    projectId: ProjectId,
  ) => Effect.Effect<{ readonly workspaceRoot: string }, WorktreeMcpFailure>;
  readonly handoffIds: (scope: McpThreadInvocationScope) => Effect.Effect<{
    readonly commandId: CommandId;
    readonly continuationMessageId: MessageId;
  }>;
}) => {
  const {
    fileSystem,
    path,
    gitWorkflow,
    threadManagement,
    failure,
    asOperationFailed,
    requireCapability,
    requireThreadScope,
    loadThread,
    loadProject,
    handoffIds,
  } = deps;
  return Effect.fn("WorktreeMcpService.changeWorkingDirectory")(function* (
    callerScope: McpInvocationScope,
    input: ChangeWorkingDirectoryMcpInput,
  ) {
    yield* requireCapability(callerScope);
    const scope = yield* requireThreadScope(callerScope);
    const projection = yield* loadThread(scope);
    if (projection.thread.archivedAt !== null) {
      return yield* failure("invalid_request", "An archived thread cannot change directories.");
    }
    const project = yield* loadProject(scope, projection.thread.projectId);
    const projectRoot = yield* fileSystem
      .realPath(project.workspaceRoot)
      .pipe(Effect.orElseSucceed(() => path.resolve(project.workspaceRoot)));
    const previousCwd = projection.thread.worktreePath ?? projectRoot;
    const requested =
      input.path === null
        ? projectRoot
        : path.resolve(previousCwd, expandHomePath(input.path, yield* HostProcess.HomeDirectory));
    const cwd = yield* fileSystem
      .realPath(requested)
      .pipe(asOperationFailed("Unable to resolve the working directory"));
    const stat = yield* fileSystem
      .stat(cwd)
      .pipe(asOperationFailed("Unable to read the working directory"));
    if (stat.type !== "Directory") {
      return yield* failure(
        "invalid_request",
        "The working directory must be an existing directory.",
      );
    }
    const branch = yield* gitWorkflow.localStatus({ cwd }).pipe(
      Effect.map((status) => (status.isRepo ? status.refName : null)),
      Effect.orElseSucceed(() => null),
    );
    const ids = yield* handoffIds(scope);
    const bound = yield* Effect.uninterruptible(
      threadManagement
        .dispatch({
          type: "thread.metadata.update",
          commandId: ids.commandId,
          threadId: scope.thread.threadId,
          branch,
          // Legacy name: this is the per-thread cwd override that runtimes and clients read.
          worktreePath: cwd === projectRoot ? null : cwd,
          expectedWorktreePath: projection.thread.worktreePath,
          ...(input.continuationPrompt === undefined
            ? {}
            : {
                continuation: {
                  messageId: ids.continuationMessageId,
                  text: input.continuationPrompt,
                },
              }),
        })
        .pipe(asOperationFailed("Unable to change the thread directory")),
    );
    const continuation: WorktreeMcpContinuationStatus =
      input.continuationPrompt === undefined
        ? { status: "skipped" }
        : {
            status: "scheduled",
            delivery: bound.storedEvents.some(
              ({ event }) => event.type === "run.created" && event.payload.status !== "queued",
            )
              ? "started"
              : "queued",
          };
    return {
      cwd,
      previousCwd,
      continuation,
      note: "Working directory recorded. End this turn now; the next turn runs there with the conversation preserved. Files stay in place.",
    } satisfies ChangeWorkingDirectoryMcpResult;
  });
};

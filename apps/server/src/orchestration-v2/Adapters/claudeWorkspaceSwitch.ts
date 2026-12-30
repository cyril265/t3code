import type { CanUseTool, PermissionResult, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { WORKSPACE_CHANGE_FAILED_CODE } from "../workspaceSwitch.ts";

const ClaudeCwdChangeResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ok"), cwd: Schema.String }),
  Schema.Struct({ status: Schema.Literal("needs_trust"), directory: Schema.String }),
  Schema.Struct({ status: Schema.Literal("rejected"), reason: Schema.String }),
]);
type ClaudeCwdChangeResult = typeof ClaudeCwdChangeResult.Type;
export const decodeClaudeCwdChangeResult = Schema.decodeUnknownEffect(ClaudeCwdChangeResult);

interface ClaudeCwdChange {
  readonly path: string;
  readonly trustAccepted?: boolean;
  readonly trustedDirectory?: string;
}

export type ClaudeSetCwd<E> = (input: ClaudeCwdChange) => Effect.Effect<ClaudeCwdChangeResult, E>;

export class ClaudeWorkspaceChangeError extends Schema.TaggedError<ClaudeWorkspaceChangeError>()(
  "ClaudeWorkspaceChangeError",
  {
    cwd: Schema.String,
    reason: Schema.Literals(["unsupported", "trust_declined", "rejected"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "unsupported"
      ? "This Claude Code version cannot change directories in a running session. Update Claude Code and retry."
      : this.reason === "trust_declined"
        ? "Claude's directory change was cancelled because the destination was not trusted."
        : "Claude could not change to the thread's working directory. No prompt was sent.";
  }
}

const isClaudeWorkspaceChangeError = Schema.is(ClaudeWorkspaceChangeError);

// They move Claude without T3 knowing; threads move through t3_worktree_handoff and t3_change_working_directory.
export const CLAUDE_NATIVE_WORKTREE_TOOLS = ["EnterWorktree", "ExitWorktree"] as const;

export function claudeSetCwdRequest(input: ClaudeCwdChange): {
  readonly subtype: "set_cwd";
  readonly [key: string]: unknown;
} {
  return {
    subtype: "set_cwd",
    path: input.path,
    ...(input.trustAccepted === undefined ? {} : { trust_accepted: input.trustAccepted }),
    ...(input.trustedDirectory === undefined ? {} : { trusted_directory: input.trustedDirectory }),
  };
}

export function isClaudeWorkspaceMoveResult(
  context: { readonly awaitingWorkspacePrompt: boolean },
  message: SDKMessage,
): boolean {
  // set_cwd emits an empty local-command result before the new prompt starts.
  return context.awaitingWorkspacePrompt && message.type === "result" && message.num_turns === 0;
}

function claudeWorkspaceMoveFailure(cause: Cause.Cause<unknown>) {
  return makeProviderFailure({
    cause,
    ...(Option.exists(Cause.findErrorOption(cause), isClaudeWorkspaceChangeError)
      ? { code: WORKSPACE_CHANGE_FAILED_CODE }
      : {}),
  });
}

export const makeClaudeWorkspacePrompt = Effect.fnUntraced(function* (sessionScope: Scope.Scope) {
  const promptScope = yield* Scope.fork(sessionScope);
  let promptDeferred = false;
  yield* Effect.addFinalizer(() =>
    promptDeferred ? Effect.void : Scope.close(promptScope, Exit.void),
  );
  const withPromptScope = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Scope.Scope, promptScope);
  const send = Effect.fnUntraced(function* <
    SetCwdError,
    PromptError,
    TrustError,
    PublishError,
    FailError,
    R,
  >(input: {
    readonly context: { awaitingWorkspacePrompt: boolean };
    readonly querySession: {
      settingsCwd: string | null;
      readonly stopping: boolean;
      readonly query: { readonly setCwd?: ClaudeSetCwd<SetCwdError> | undefined };
    };
    readonly turnInput: {
      readonly attemptId: string;
      readonly runtimePolicy: { readonly cwd: string | null };
    };
    readonly isCurrentTurn: Effect.Effect<boolean>;
    readonly isCurrentQuery: Effect.Effect<boolean>;
    readonly requestTrust: (
      directory: string,
      request: Parameters<CanUseTool>[2],
    ) => Effect.Effect<{ readonly behavior: PermissionResult["behavior"] }, TrustError, R>;
    readonly publishSession: (
      cwd: string,
      updatedAt: DateTime.Utc,
    ) => Effect.Effect<void, PublishError, R>;
    readonly failTurn: (
      failure: ReturnType<typeof claudeWorkspaceMoveFailure>,
      completedAt: DateTime.Utc,
    ) => Effect.Effect<void, FailError, R>;
    readonly offerPrompt: Effect.Effect<void, PromptError, R>;
  }) {
    const { querySession, turnInput } = input;
    const sendPrompt = Effect.gen(function* () {
      if (
        !(yield* input.isCurrentTurn) ||
        !(yield* input.isCurrentQuery) ||
        querySession.stopping
      ) {
        return yield* Effect.interrupt;
      }
      yield* input.offerPrompt;
    });
    const nextCwd = turnInput.runtimePolicy.cwd;
    if (nextCwd === null || querySession.settingsCwd === nextCwd) {
      return yield* sendPrompt;
    }
    input.context.awaitingWorkspacePrompt = true;
    const move = Effect.gen(function* () {
      const setCwd = querySession.query.setCwd;
      if (setCwd === undefined) {
        return yield* new ClaudeWorkspaceChangeError({ cwd: nextCwd, reason: "unsupported" });
      }
      let result = yield* setCwd({ path: nextCwd });
      if (result.status === "needs_trust") {
        const directory = result.directory;
        const decision = yield* input.requestTrust(directory, {
          toolUseID: `workspace-trust:${turnInput.attemptId}`,
          requestId: `workspace-trust:${turnInput.attemptId}`,
          signal: yield* Effect.abortSignal,
          title: `Trust project configuration and switch Claude to ${directory}`,
        });
        if (decision.behavior !== "allow") {
          return yield* new ClaudeWorkspaceChangeError({ cwd: nextCwd, reason: "trust_declined" });
        }
        result = yield* setCwd({ path: nextCwd, trustAccepted: true, trustedDirectory: directory });
      }
      if (result.status !== "ok") {
        return yield* new ClaudeWorkspaceChangeError({ cwd: nextCwd, reason: "rejected" });
      }
      querySession.settingsCwd = nextCwd;
      yield* input.publishSession(nextCwd, yield* DateTime.now);
    }).pipe(
      Effect.mapError((cause) =>
        isClaudeWorkspaceChangeError(cause)
          ? cause
          : new ClaudeWorkspaceChangeError({ cwd: nextCwd, reason: "rejected", cause }),
      ),
    );
    // Trust replies use the same effect worker as turn start, so return before waiting.
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        yield* move.pipe(
          Effect.andThen(sendPrompt),
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              if (Cause.hasInterruptsOnly(cause) || !(yield* input.isCurrentTurn)) return;
              const completedAt = yield* DateTime.now;
              yield* input.failTurn(claudeWorkspaceMoveFailure(cause), completedAt);
            }),
          ),
          Effect.provideService(Scope.Scope, promptScope),
          Effect.ensuring(Scope.close(promptScope, Exit.void)),
          Effect.forkIn(sessionScope),
        );
        promptDeferred = true;
      }),
    );
  });
  return { withPromptScope, send };
});

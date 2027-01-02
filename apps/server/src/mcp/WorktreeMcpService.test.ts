import { describe, expect, it, vi } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { GitCommandError } from "@t3tools/contracts/git";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WorktreeMcpHandoffInput } from "@t3tools/contracts/worktreeMcp";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsStatusBroadcaster from "../vcs/VcsStatusBroadcaster.ts";
import type * as McpInvocationContext from "./McpInvocationContext.ts";
import * as WorktreeMcpService from "./WorktreeMcpService.ts";

const environmentId = EnvironmentId.make("environment-worktree-test");
const threadId = ThreadId.make("thread-worktree-test");
const projectId = ProjectId.make("project-worktree-test");
const workspaceRoot = "/repo/project";
const claudeInstanceId = ProviderInstanceId.make("claudeAgent");
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const claudeAdapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId: claudeInstanceId,
  driver: claudeDriver,
  getCapabilities: () => Effect.succeed(ClaudeProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("No provider process needed"),
};

const scope: McpInvocationContext.McpInvocationScope = {
  environmentId,
  requestNamespace: "provider-session-worktree-test",
  thread: {
    threadId,
    providerSessionId: "provider-session-worktree-test",
    providerInstanceId: claudeInstanceId,
  },
  client: undefined,
  capabilities: new Set(["preview", "worktree"]),
  issuedAt: 1,
};

interface ThreadFixture {
  readonly archivedAt?: string | null;
  readonly linkOrigin?: OrchestrationV2ThreadProjection["thread"]["linkOrigin"];
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
}

interface HarnessOptions {
  readonly workspaceRoot?: string;
  readonly realRefs?: boolean;
  readonly capabilities?: McpInvocationContext.McpInvocationScope["capabilities"];
  readonly notARepo?: boolean;
  readonly dispatchFails?: boolean;
  readonly createWorktreeGate?: Effect.Effect<void>;
  readonly createWorktreeStarted?: Effect.Effect<void>;
  readonly threadAttachedOnRecheck?: boolean;
  readonly setupScript?: "dies";
  readonly statFails?: boolean;
  readonly git?: Partial<GitWorkflowService.GitWorkflowService["Service"]>;
  readonly thread?: ThreadFixture;
  readonly currentBranch?: string | null;
  readonly projectNewWorktreesStartFromOrigin?: boolean;
  readonly dispatchDies?: boolean;
  readonly dispatchCause?: unknown;
  readonly dispatchInterrupts?: boolean;
  readonly dispatchGate?: Effect.Effect<void>;
  readonly existingBranchWorktreePath?: string | null;
  readonly worktreeBaseMissing?: boolean;
}

const makeHarness = (options: HarnessOptions = {}) => {
  const thread = options.thread ?? {};
  const dispatch = vi.fn(
    (
      command: Parameters<
        ThreadManagementService.ThreadManagementService["Service"]["dispatch"]
      >[0],
    ) => command,
  );
  const listLocalBranchNames = vi.fn((_: string) =>
    Effect.succeed(
      options.existingBranchWorktreePath === undefined ? ["dev"] : ["dev", "feature/taken"],
    ),
  );
  const removeWorktree = vi.fn((_: unknown) => Effect.void);
  const deleteLocalBranch = vi.fn((_: unknown) => Effect.void);
  const fetchWorktreeBaseCommit = vi.fn((_: unknown) =>
    options.worktreeBaseMissing
      ? Effect.succeed(null)
      : Effect.succeed({ commitSha: "abc123", remoteRefName: "origin/dev" }),
  );
  let createdWorktree = false;
  const createWorktree = vi.fn(
    (input: { readonly newRefName?: string | undefined; readonly path: string | null }) =>
      Effect.sync(() => {
        createdWorktree = true;
      }).pipe(
        Effect.andThen(options.createWorktreeStarted ?? Effect.void),
        Effect.andThen(options.createWorktreeGate ?? Effect.void),
        Effect.as({
          worktree: {
            path: input.path ?? `/worktrees/project/${input.newRefName}`,
            refName: input.newRefName ?? "detached",
          },
        }),
      ),
  );
  const listRefs = vi.fn((input: { readonly cwd: string; readonly query?: string | undefined }) =>
    Effect.succeed({
      refs:
        options.existingBranchWorktreePath === undefined
          ? []
          : [
              {
                name: input.query ?? "",
                current: false,
                isDefault: false,
                worktreePath: options.existingBranchWorktreePath,
              },
            ],
      isRepo: true,
      hasPrimaryRemote: true,
      nextCursor: null,
      totalCount: options.existingBranchWorktreePath === undefined ? 0 : 1,
    }),
  );
  const localStatus = vi.fn((_: unknown) =>
    Effect.succeed({
      isRepo: !options.notARepo,
      hasPrimaryRemote: true,
      isDefaultRef: false,
      refName: options.currentBranch === undefined ? "dev" : options.currentBranch,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
    }),
  );
  const refreshAfterCheckout = vi.fn((_: string) => Effect.void);
  const runForThread = vi.fn((input: { readonly worktreePath: string }) =>
    options.setupScript === "dies"
      ? Effect.die(new Error("setup runner defect"))
      : Effect.succeed({
          status: "started",
          async: false,
          scriptId: "setup",
          scriptName: "Setup",
          scriptCommand: "vp install",
          terminalId: "setup-terminal",
          cwd: input.worktreePath,
        } as const),
  );

  const layerDatabase = SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer));
  const layerConfig = ServerConfig.layerTest(process.cwd(), {
    prefix: "t3-worktree-mcp-test-",
  }).pipe(Layer.provide(NodeServices.layer));
  const layerSettings = ServerSettings.layerTest({
    newWorktreesStartFromOrigin: false,
    ...(options.projectNewWorktreesStartFromOrigin === undefined
      ? {}
      : {
          projectSettingsOverrides: {
            [projectId]: {
              newWorktreesStartFromOrigin: options.projectNewWorktreesStartFromOrigin,
            },
          },
        }),
  });
  const layerEnvironment = Layer.succeed(
    ServerEnvironment.ServerEnvironment,
    ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: Effect.succeed(environmentId),
      getDescriptor: Effect.succeed(descriptorOf(environmentId, "Worktree Test")),
    }),
  );
  const layerSecrets = ServerSecretStore.layer.pipe(
    Layer.provide(layerConfig),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const layerStores = Layer.mergeAll(
    layerDatabase,
    EventStore.layer.pipe(Layer.provide(layerDatabase)),
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase), Layer.provide(NodeCrypto.layer)),
  );
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    { name: "worktree-mcp-service" },
    ProviderAdapterRegistry.layerFromAdapters([claudeAdapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  );
  const layerBaseThreads = ThreadManagementService.layer.pipe(
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(Layer.merge(layerOrchestrator, layerSettings)),
    Layer.provideMerge(EventSink.layer.pipe(Layer.provide(layerStores))),
    Layer.provideMerge(layerStores),
  );
  const layerPeers = PeerMcpClient.layer.pipe(
    Layer.provideMerge(PeerLinks.layer),
    Layer.provide(FetchHttpClient.layer),
  );
  const layerSupport = McpToolkitSupport.layerMcpToolkitSupport.pipe(
    Layer.provideMerge(layerPeers),
    Layer.provideMerge(layerBaseThreads),
    Layer.provideMerge(layerSecrets),
    Layer.provideMerge(layerEnvironment),
    Layer.provideMerge(layerSettings),
    Layer.provideMerge(layerConfig),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const layerSeed = Layer.effectDiscard(
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      yield* projectStore.apply({
        sequence: 1,
        eventId: EventId.make("seed:project:worktree"),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: "2026-01-01T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId,
          title: "Worktree test project",
          workspaceRoot: options.workspaceRoot ?? workspaceRoot,
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("seed:thread:worktree"),
        threadId,
        projectId,
        title: "Worktree test thread",
        modelSelection: { instanceId: claudeInstanceId, model: "claude-test" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: thread.branch ?? null,
        worktreePath: thread.worktreePath ?? null,
        ...(thread.linkOrigin === undefined ? {} : { linkOrigin: thread.linkOrigin }),
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("seed:run:worktree"),
        threadId,
        messageId: MessageId.make("seed:msg:worktree"),
        text: "Move to a worktree.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      if (thread.archivedAt) {
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("seed:archive:worktree"),
          threadId,
        });
      }
    }),
  );
  const layerWrappedThreads = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
      ThreadManagementService.ThreadManagementService.of({
        ...real,
        getThreadRecords: (id, tables) =>
          real.getThreadRecords(id, tables).pipe(
            Effect.map((projection) =>
              options.threadAttachedOnRecheck && createdWorktree
                ? {
                    ...projection,
                    thread: { ...projection.thread, worktreePath: "/worktrees/project/raced" },
                  }
                : projection,
            ),
          ),
        dispatch: (command) =>
          Effect.sync(() => dispatch(command)).pipe(
            Effect.andThen(options.dispatchGate ?? Effect.void),
            Effect.andThen(
              options.dispatchInterrupts
                ? Effect.interrupt
                : options.dispatchDies
                  ? Effect.die(new Error("dispatch defect"))
                  : options.dispatchFails || options.dispatchCause !== undefined
                    ? Effect.fail(
                        new Orchestrator.OrchestratorDispatchError({
                          commandId: command.commandId,
                          commandType: command.type,
                          cause: options.dispatchCause,
                        }),
                      )
                    : real.dispatch(command),
            ),
          ),
      }),
    ),
  );
  const layerWrappedGit = Layer.effect(
    GitWorkflowService.GitWorkflowService,
    Effect.map(GitWorkflowService.GitWorkflowService, (real) =>
      GitWorkflowService.GitWorkflowService.of({
        ...real,
        localStatus,
        listRefs: options.realRefs ? real.listRefs : listRefs,
        listLocalBranchNames,
        repositoryRoot: options.realRefs ? real.repositoryRoot : (cwd) => Effect.succeed(cwd),
        currentBranch: options.realRefs
          ? real.currentBranch
          : () =>
              Effect.succeed(options.currentBranch === undefined ? "dev" : options.currentBranch),
        prepareWorktreeCheckout: () => Effect.succeed(Effect.succeed(null)),
        fetchWorktreeBaseCommit,
        createWorktree,
        removeWorktree,
        deleteLocalBranch,
        ...options.git,
      }),
    ),
  );
  const layerWrappedSetupRunner = Layer.effect(
    ProjectSetupScriptRunner.ProjectSetupScriptRunner,
    Effect.map(ProjectSetupScriptRunner.ProjectSetupScriptRunner, (real) =>
      ProjectSetupScriptRunner.ProjectSetupScriptRunner.of({
        ...real,
        runForThread,
      }),
    ),
  );
  const layerVcsBroadcaster = Layer.effect(
    VcsStatusBroadcaster.VcsStatusBroadcaster,
    Effect.map(VcsStatusBroadcaster.VcsStatusBroadcaster, (real) =>
      VcsStatusBroadcaster.VcsStatusBroadcaster.of({
        ...real,
        refreshAfterCheckout,
      }),
    ),
  ).pipe(
    Layer.provide(
      VcsStatusBroadcaster.layer.pipe(
        Layer.provide(VcsStatusBroadcaster.layerAutoPullPolicy),
        Layer.provide(
          BackgroundPolicy.layer.pipe(
            Layer.provide(Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make())),
          ),
        ),
      ),
    ),
  );

  const layerFileSystem = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) =>
      FileSystem.FileSystem.of({
        ...real,
        stat: options.statFails
          ? () =>
              Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "stat",
                  pathOrDescriptor: "/worktrees/project/unreadable",
                }),
              )
          : real.stat,
      }),
    ),
  );

  const layer = WorktreeMcpService.layer.pipe(
    Layer.provide(layerFileSystem),
    Layer.provide(layerSeed),
    Layer.provide(layerWrappedThreads),
    Layer.provide(layerWrappedGit),
    Layer.provide(layerWrappedSetupRunner),
    Layer.provide(layerVcsBroadcaster),
    Layer.provideMerge(layerSupport),
  );

  return {
    layer,
    scope: { ...scope, capabilities: options.capabilities ?? scope.capabilities },
    dispatch,
    listRefs,
    deleteLocalBranch,
    refreshAfterCheckout,
    fetchWorktreeBaseCommit,
    createWorktree,
    removeWorktree,
    runForThread,
  };
};

const expectTypedFailure = (exit: Exit.Exit<unknown, unknown>, expected: object): void => {
  if (!Exit.isFailure(exit)) {
    expect.fail(`Expected a failure exit, got: ${JSON.stringify(exit)}`);
  }
  const reason = exit.cause.reasons[0];
  if (reason?._tag !== "Fail") {
    expect.fail(`Expected a typed Fail cause, got: ${reason?._tag ?? "no reason"}`);
  }
  expect(reason.error).toMatchObject(expected);
};

const runHandoff = (
  harness: ReturnType<typeof makeHarness>,
  input: Parameters<WorktreeMcpService.WorktreeMcpService["Service"]["handoff"]>[1],
  activeRunId: RunId | null = null,
) =>
  Effect.gen(function* () {
    const service = yield* WorktreeMcpService.WorktreeMcpService;
    return yield* service.handoff(harness.scope, input, activeRunId);
  }).pipe(Effect.provide(harness.layer));

const runStatus = (harness: ReturnType<typeof makeHarness>) =>
  Effect.gen(function* () {
    const service = yield* WorktreeMcpService.WorktreeMcpService;
    return yield* service.status(harness.scope);
  }).pipe(Effect.provide(harness.layer));

const decodeHandoffInput = Schema.decodeUnknownEffect(WorktreeMcpHandoffInput);

it.effect.each([
  "absolute",
  "other-repo",
  "relative",
  "subdirectory",
  "home",
  "symlink",
  "reset",
  "file",
  "missing",
  "git-unavailable",
  "dispatch-failure",
  "no-continuation",
  "archived",
  "denied",
  "threadless",
] as const)("changes the working directory without requiring a worktree (%s)", (scenario) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs
      .makeTempDirectoryScoped({ prefix: "t3-change-cwd-" })
      .pipe(Effect.flatMap((directory) => fs.realPath(directory)));
    const projectDir = path.join(root, "project");
    const currentDir = path.join(root, "current");
    const otherDir = path.join(root, "other");
    const child = path.join(currentDir, "child");
    for (const directory of [projectDir, currentDir, otherDir, child]) {
      yield* fs.makeDirectory(directory, { recursive: true });
    }
    const link = path.join(root, "alias");
    yield* fs.symlink(otherDir, link);
    const file = path.join(root, "note.txt");
    yield* fs.writeFileString(file, "Keep this file unchanged.");
    const harness = makeHarness({
      workspaceRoot: projectDir,
      thread: {
        worktreePath: currentDir,
        archivedAt: scenario === "archived" ? "2026-01-02T00:00:00.000Z" : null,
      },
      notARepo: scenario !== "other-repo",
      currentBranch: "other-repo-branch",
      ...(scenario === "denied" ? { capabilities: new Set() } : {}),
      dispatchFails: scenario === "dispatch-failure",
      ...(scenario === "git-unavailable"
        ? {
            git: {
              localStatus: ({ cwd }) =>
                Effect.fail(
                  new GitCommandError({
                    operation: "status",
                    command: "git",
                    cwd,
                    detail: "Git unavailable in this fixture.",
                  }),
                ),
            },
          }
        : {}),
    });
    const inputPath =
      scenario === "reset"
        ? null
        : scenario === "relative"
          ? "../other"
          : scenario === "subdirectory"
            ? "child"
            : scenario === "home"
              ? "~/other"
              : scenario === "symlink"
                ? link
                : scenario === "file"
                  ? file
                  : scenario === "missing"
                    ? path.join(root, "missing")
                    : otherDir;
    const expectedCwd =
      scenario === "reset" ? projectDir : scenario === "subdirectory" ? child : otherDir;
    const scope =
      scenario === "threadless" ? { ...harness.scope, thread: undefined } : harness.scope;
    const exit = yield* Effect.gen(function* () {
      const service = yield* WorktreeMcpService.WorktreeMcpService;
      return yield* service.changeWorkingDirectory(scope, {
        path: inputPath,
        ...(scenario === "no-continuation"
          ? {}
          : { continuationPrompt: "Run pwd in the new directory." }),
      });
    }).pipe(
      Effect.provide(harness.layer),
      Effect.provideService(HostProcess.HomeDirectory, root),
      Effect.exit,
    );
    const rejected = [
      "file",
      "missing",
      "dispatch-failure",
      "archived",
      "denied",
      "threadless",
    ].includes(scenario);
    if (rejected) {
      expectTypedFailure(exit, {
        code:
          scenario === "denied"
            ? "capability_denied"
            : scenario === "threadless"
              ? "thread_credential_required"
              : scenario === "missing" || scenario === "dispatch-failure"
                ? "operation_failed"
                : "invalid_request",
      });
      if (scenario !== "dispatch-failure") expect(harness.dispatch).not.toHaveBeenCalled();
    } else {
      expect(Exit.isSuccess(exit)).toBe(true);
      if (Exit.isSuccess(exit)) {
        expect(exit.value).toMatchObject({
          cwd: expectedCwd,
          previousCwd: currentDir,
          continuation: {
            status: scenario === "no-continuation" ? "skipped" : "scheduled",
          },
        });
      }
      expect(harness.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreePath: scenario === "reset" ? null : expectedCwd,
          branch: scenario === "other-repo" ? "other-repo-branch" : null,
          expectedWorktreePath: currentDir,
        }),
      );
      const command = harness.dispatch.mock.calls[0]?.[0];
      if (scenario === "no-continuation") {
        expect(command).not.toHaveProperty("continuation");
      } else {
        expect(command).toMatchObject({
          continuation: {
            messageId: expect.any(String),
            text: "Run pwd in the new directory.",
          },
        });
      }
    }
    expect(harness.listRefs).not.toHaveBeenCalled();
    expect(harness.createWorktree).not.toHaveBeenCalled();
    expect(yield* fs.readFileString(file)).toBe("Keep this file unchanged.");
  }).pipe(Effect.provide(NodeServices.layer)),
);

describe("t3_worktree_handoff", () => {
  it.effect("rolls back a late handoff when another run has taken over the thread", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        runHandoff(harness, { branch: "feature/late" }, RunId.make("run:previous")),
      );
      expectTypedFailure(exit, { code: "operation_failed" });
      expect(harness.removeWorktree).toHaveBeenCalledWith({
        cwd: workspaceRoot,
        path: "/worktrees/project/feature/late",
        force: true,
      });
      expect(harness.runForThread).not.toHaveBeenCalled();
    });
  });

  // regression: #22971 a separate send let the detach settle the run before its follow-up existed
  it.effect("commits the continuation with the thread binding", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* WorktreeMcpService.WorktreeMcpService;
      const caller = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      yield* service.handoff(harness.scope, { branch: "feature/continue" }, caller.id);
      expect(harness.dispatch).toHaveBeenCalledTimes(1);
      expect(harness.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "thread.metadata.update",
          worktreePath: "/worktrees/project/feature/continue",
          continuation: expect.objectContaining({ resumeRunId: caller.id }),
        }),
      );
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("uses the fetched commit and remote PR base for an explicit local alias", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const git = yield* GitVcsDriver.GitVcsDriver;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "handoff-remote-base-" });
      const cwd = `${directory}/repo`;
      const remote = `${directory}/remote.git`;
      const worktreePath = `${directory}/worktree`;
      yield* fs.makeDirectory(cwd);
      const command = (at: string, args: string[]) =>
        git.execute({ operation: "handoff-test", cwd: at, args });
      yield* command(cwd, ["init", "-b", "stable"]);
      yield* command(cwd, ["config", "user.name", "Test"]);
      yield* command(cwd, ["config", "user.email", "test@example.test"]);
      yield* command(cwd, ["commit", "--allow-empty", "-m", "remote base"]);
      const remoteHead = (yield* command(cwd, ["rev-parse", "HEAD"])).stdout.trim();
      yield* command(cwd, ["init", "--bare", remote]);
      yield* command(cwd, ["remote", "add", "upstream", remote]);
      yield* command(cwd, ["push", "-u", "upstream", "stable:release"]);
      yield* command(cwd, ["commit", "--allow-empty", "-m", "local only"]);
      const harness = makeHarness({
        git: {
          fetchWorktreeBaseCommit: (input) => git.fetchWorktreeBaseCommit({ ...input, cwd }),
          createWorktree: (input) => git.createWorktree({ ...input, cwd, path: worktreePath }),
        },
      });
      const result = yield* runHandoff(harness, {
        branch: "feature/from-remote",
        baseRef: "stable",
        startFromOrigin: true,
        runSetupScript: false,
      });

      expect(result.worktreePath).toBe(worktreePath);
      expect(result.startedFromOrigin).toBe(true);
      expect(result.setupScript).toEqual({ status: "skipped" });
      expect((yield* command(worktreePath, ["rev-parse", "HEAD"])).stdout.trim()).toBe(remoteHead);
      const preview = yield* git.getReviewDiffPreview({ cwd: worktreePath });
      const comparisonBase = preview.sources.find(
        (source) => source.kind === "branch-range",
      )!.baseRef;
      expect(
        (yield* command(worktreePath, ["rev-parse", `${comparisonBase}^{commit}`])).stdout.trim(),
      ).toBe(remoteHead);
    }).pipe(
      Effect.provide(
        GitVcsDriver.layer.pipe(
          Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "handoff-remote-git-" })),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );

  it.effect("moves a thread that already has a worktree into a new one", () => {
    const harness = makeHarness({
      thread: { branch: "feature/existing", worktreePath: "/worktrees/project/existing" },
    });
    return Effect.gen(function* () {
      const result = yield* runHandoff(harness, { branch: "feature/second" });
      expect(result.worktreePath).toBe("/worktrees/project/feature/second");
      expect(harness.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreePath: "/worktrees/project/feature/second",
          expectedWorktreePath: "/worktrees/project/existing",
        }),
      );
    });
  });

  it.effect("names the checkout of a taken branch or the branch blocking a handoff", () => {
    const harness = makeHarness({ existingBranchWorktreePath: "/elsewhere/checkout" });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(runHandoff(harness, { branch: "feature/taken" }));
      expectTypedFailure(exit, {
        code: "invalid_request",
        message: expect.stringMatching(/feature\/taken.*already exists.*\/elsewhere\/checkout/s),
      });
      for (const [branch, blocker] of [
        ["dev/login", "dev"],
        ["feature", "feature/taken"],
      ] as const) {
        const conflict = yield* Effect.exit(runHandoff(harness, { branch, startFromOrigin: true }));
        expectTypedFailure(conflict, {
          code: "invalid_request",
          message: expect.stringContaining(
            `'${branch}' conflicts with existing branch '${blocker}'`,
          ),
        });
      }
      expect(harness.createWorktree).not.toHaveBeenCalled();
      expect(harness.fetchWorktreeBaseCommit).not.toHaveBeenCalled();
    });
  });

  it.effect("propagates an interrupted dispatch without rolling back the worktree", () => {
    const harness = makeHarness({ dispatchInterrupts: true });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(runHandoff(harness, { branch: "feature/dispatch-int" }));
      if (!Exit.isFailure(exit)) {
        return expect.fail("expected a failure exit");
      }
      expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      expect(harness.removeWorktree).not.toHaveBeenCalled();
    });
  });

  it.effect("falls back to the local base when no remote holds it", () => {
    const harness = makeHarness({ worktreeBaseMissing: true });
    return Effect.gen(function* () {
      const result = yield* runHandoff(harness, {
        branch: "feature/local-fallback",
        baseRef: "dev",
        startFromOrigin: true,
      });
      expect(harness.createWorktree).toHaveBeenCalledWith(
        expect.objectContaining({ refName: "dev", baseRefName: "dev" }),
        expect.anything(),
      );
      expect(result.startedFromOrigin).toBe(false);
    });
  });

  it.effect("defaults startFromOrigin to the project's override", () => {
    const harness = makeHarness({ projectNewWorktreesStartFromOrigin: true });
    return Effect.gen(function* () {
      const result = yield* runHandoff(harness, { branch: "feature/project-origin" });
      expect(harness.fetchWorktreeBaseCommit).toHaveBeenCalled();
      expect(result.startedFromOrigin).toBe(true);
    });
  });

  it.effect("removes the created worktree when the thread update dies with a defect", () => {
    const harness = makeHarness({ dispatchDies: true });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(runHandoff(harness, { branch: "feature/dispatch-defect" }));
      expectTypedFailure(exit, {
        _tag: "WorktreeMcpFailure",
        code: "operation_failed",
        message:
          "Unable to re-point the thread at the worktree: The operation could not be completed.",
      });
      expect(harness.removeWorktree).toHaveBeenCalledWith({
        cwd: workspaceRoot,
        path: "/worktrees/project/feature/dispatch-defect",
        force: true,
      });
    });
  });

  it.effect.each([
    {
      cause: "The current session is still running background agents or commands.",
      reason: "The current session is still running background agents or commands.",
    },
    {
      cause: new Error("internal diagnostics /secret/path"),
      reason: "The operation could not be completed.",
    },
  ])("reports only the orchestrator's own rejection text (%#)", ({ cause, reason }) => {
    const harness = makeHarness({ dispatchCause: cause });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(runHandoff(harness, { branch: "feature/dispatch-rejected" }));
      expectTypedFailure(exit, {
        _tag: "WorktreeMcpFailure",
        code: "operation_failed",
        message: `Unable to re-point the thread at the worktree: ${reason}`,
      });
    });
  });

  it.effect("re-checks attachment after creating the worktree and backs out on a race", () => {
    const harness = makeHarness({ threadAttachedOnRecheck: true });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(runHandoff(harness, { branch: "feature/raced" }));
      expectTypedFailure(exit, { _tag: "WorktreeMcpFailure", code: "invalid_request" });
      expect(harness.createWorktree).toHaveBeenCalledTimes(1);
      expect(harness.removeWorktree).toHaveBeenCalledWith({
        cwd: workspaceRoot,
        path: "/worktrees/project/feature/raced",
        force: true,
      });
      expect(harness.deleteLocalBranch).toHaveBeenCalledWith({
        cwd: workspaceRoot,
        refName: "feature/raced",
        force: true,
      });
      expect(harness.dispatch).not.toHaveBeenCalled();
    });
  });

  it.effect("skips the setup script when the handoff lacks project command permission", () => {
    const harness = makeHarness({
      thread: {
        linkOrigin: {
          sessionId: "mcp-session:linked",
          label: "Linked laptop",
          access: "auto-accept-edits",
        },
      },
    });
    return Effect.gen(function* () {
      const result = yield* runHandoff(harness, { branch: "feature/linked" });
      expect(result.setupScript).toEqual({ status: "skipped" });
      expect(harness.runForThread).not.toHaveBeenCalled();
    });
  });

  it.effect("runs the setup script even when interrupted during the binding dispatch", () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const harness = makeHarness({
        dispatchGate: Deferred.succeed(reached, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
        ),
      });

      const fiber = yield* Effect.forkChild(runHandoff(harness, { branch: "feature/interrupted" }));
      yield* Deferred.await(reached);
      const interruption = yield* Effect.forkChild(Fiber.interrupt(fiber));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.await(fiber);
      yield* Fiber.join(interruption);

      expect(harness.dispatch).toHaveBeenCalledTimes(1);
      expect(harness.runForThread).toHaveBeenCalledTimes(1);
    }),
  );

  it.effect("creates the worktree in the managed directory even when a call names a path", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const input = yield* decodeHandoffInput({
        branch: "feature/elsewhere",
        path: "/home/user/.ssh/checkout",
      });
      const result = yield* runHandoff(harness, input);
      expect(harness.createWorktree).toHaveBeenCalledWith(
        expect.objectContaining({ path: null }),
        expect.anything(),
      );
      expect(result.worktreePath).toBe("/worktrees/project/feature/elsewhere");
    });
  });

  it.effect("releases the per-thread guard after a failed handoff", () => {
    const harness = makeHarness({
      thread: { archivedAt: "2026-01-02T00:00:00.000Z" },
    });
    return Effect.gen(function* () {
      const service = yield* WorktreeMcpService.WorktreeMcpService;

      const first = yield* Effect.exit(
        service.handoff(harness.scope, { branch: "feature/guard-1" }, null),
      );
      expectTypedFailure(first, { _tag: "WorktreeMcpFailure", code: "invalid_request" });
      const second = yield* Effect.exit(
        service.handoff(harness.scope, { branch: "feature/guard-2" }, null),
      );
      expectTypedFailure(second, { _tag: "WorktreeMcpFailure", code: "invalid_request" });
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("serializes concurrent handoffs for the same thread", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const harness = makeHarness({
        createWorktreeGate: Deferred.await(gate),
        createWorktreeStarted: Deferred.succeed(started, undefined).pipe(Effect.asVoid),
      });

      yield* Effect.gen(function* () {
        const service = yield* WorktreeMcpService.WorktreeMcpService;
        const first = yield* Effect.forkChild(
          Effect.exit(service.handoff(harness.scope, { branch: "feature/race-1" }, null)),
        );
        yield* Deferred.await(started);

        const second = yield* Effect.exit(
          service.handoff(harness.scope, { branch: "feature/race-2" }, null),
        );
        expectTypedFailure(second, { _tag: "WorktreeMcpFailure", code: "handoff_in_progress" });

        yield* Deferred.succeed(gate, undefined);
        const firstExit = yield* Fiber.join(first);
        expect(Exit.isSuccess(firstExit)).toBe(true);
        expect(harness.createWorktree).toHaveBeenCalledTimes(1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("reports a setup script defect without failing the handoff", () => {
    const harness = makeHarness({ setupScript: "dies" });
    return Effect.gen(function* () {
      const result = yield* runHandoff(harness, { branch: "feature/setup-dies" });
      expect(result.setupScript).toEqual({ status: "failed", detail: "setup runner defect" });
      expect(harness.dispatch).toHaveBeenCalled();
    });
  });
});

describe("t3_worktree_status", () => {
  it.effect("reports an attached thread's worktree and branch", () => {
    const harness = makeHarness({
      git: { currentBranch: () => Effect.succeed("feature/existing") },
      thread: {
        worktreePath: "/worktrees/project/existing",
        branch: "feature/existing",
      },
      projectNewWorktreesStartFromOrigin: true,
    });
    return Effect.gen(function* () {
      const result = yield* runStatus(harness);
      expect(result).toMatchObject({
        attached: true,
        worktreePath: "/worktrees/project/existing",
        branch: "feature/existing",
        defaultStartFromOrigin: true,
      });
    });
  });
});

describe("t3_worktree_list", () => {
  const listRefs = (harness: ReturnType<typeof makeHarness>, worktreePath: string | null) =>
    Effect.gen(function* () {
      const service = yield* WorktreeMcpService.WorktreeMcpService;
      return yield* service.listRefs({ worktreePath, workspaceRoot });
    }).pipe(Effect.provide(harness.layer));

  it.effect("lists refs from the thread's worktree, or the project root once it was removed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const worktreePath = yield* fs.makeTempDirectoryScoped({ prefix: "worktree-list-" });
      yield* fs.writeFileString(
        `${worktreePath}/.git`,
        "gitdir: /repo/project/.git/worktrees/test",
      );
      const harness = makeHarness();
      yield* listRefs(harness, worktreePath);
      yield* listRefs(harness, `${worktreePath}/removed`);
      expect(harness.listRefs.mock.calls.map(([input]) => input.cwd)).toEqual([
        worktreePath,
        workspaceRoot,
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails instead of falling back when the worktree cannot be checked", () => {
    const harness = makeHarness({ statFails: true });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(listRefs(harness, "/worktrees/project/unreadable"));
      expectTypedFailure(exit, { _tag: "PlatformError" });
      expect(harness.listRefs).not.toHaveBeenCalled();
    });
  });
});

describe("t3_worktree_status", () => {
  it.live(
    "reports the branch checked out in the project folder, and none for a detached HEAD",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const git = yield* GitVcsDriver.GitVcsDriver;
        const repo = yield* fs.makeTempDirectoryScoped({ prefix: "mcp-status-" });
        const projectFolder = `${repo}/packages/app`;
        yield* fs.makeDirectory(projectFolder, { recursive: true });
        const run = (...args: ReadonlyArray<string>) =>
          git.execute({ operation: "status-test", cwd: repo, args });
        yield* run("init", "-b", "main");
        yield* run("switch", "-c", "feature");
        const harness = makeHarness({
          realRefs: true,
          workspaceRoot: projectFolder,
          thread: { branch: "main" },
        });
        yield* Effect.gen(function* () {
          const service = yield* WorktreeMcpService.WorktreeMcpService;
          const result = yield* service.status(harness.scope);
          expect(result.attached).toBe(false);
          expect(result.branch).toBe("feature");

          yield* run(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.test",
            "commit",
            "--allow-empty",
            "-m",
            "base",
          );
          yield* run("switch", "--detach");
          expect((yield* service.status(harness.scope)).branch).toBeNull();
        }).pipe(Effect.provide(harness.layer));
      }).pipe(
        Effect.provide(
          GitVcsDriver.layer.pipe(
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "mcp-status-" })),
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          ),
        ),
        Effect.scoped,
      ),
  );

  it.live(
    "reports no branch for a detached HEAD, and the saved one once the worktree is gone",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const git = yield* GitVcsDriver.GitVcsDriver;
        const repo = yield* fs.makeTempDirectoryScoped({ prefix: "mcp-detached-" });
        const worktreePath = `${repo}/worktree`;
        const run = (...args: ReadonlyArray<string>) =>
          git.execute({ operation: "detached-test", cwd: repo, args });
        yield* run("init", "-b", "main");
        yield* run(
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.test",
          "commit",
          "--allow-empty",
          "-m",
          "base",
        );
        yield* run("switch", "--detach");
        yield* run("worktree", "add", "--detach", worktreePath);

        const harness = makeHarness({
          realRefs: true,
          thread: { branch: "feature/start", worktreePath },
        });
        yield* Effect.gen(function* () {
          const service = yield* WorktreeMcpService.WorktreeMcpService;
          expect((yield* service.status(harness.scope)).branch).toBeNull();

          // Git now answers for the repository around the leftover folder.
          yield* run("worktree", "remove", worktreePath);
          yield* fs.makeDirectory(`${worktreePath}/node_modules`, { recursive: true });
          expect((yield* service.status(harness.scope)).branch).toBe("feature/start");
          yield* run("switch", "main");
          expect((yield* service.status(harness.scope)).branch).toBe("feature/start");
        }).pipe(Effect.provide(harness.layer));
      }).pipe(
        Effect.provide(
          GitVcsDriver.layer.pipe(
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "mcp-detached-" })),
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          ),
        ),
        Effect.scoped,
      ),
  );

  // regression: #51676 status returned the recorded branch after the agent switched it in the shell
  it.effect("reports the branch Git has checked out in the thread's worktree", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const worktreePath = yield* fs.makeTempDirectoryScoped({ prefix: "mcp-switched-" });
      yield* fs.writeFileString(`${worktreePath}/.git`, "gitdir: /repo/.git/worktrees/start\n");
      const harness = makeHarness({
        thread: { branch: "feature/start", worktreePath },
        currentBranch: "feature/switched",
        git: { currentBranch: () => Effect.succeed("feature/switched") },
      });
      yield* Effect.gen(function* () {
        const service = yield* WorktreeMcpService.WorktreeMcpService;
        const result = yield* service.status(harness.scope);
        expect(result.branch).toBe("feature/switched");
        expect(harness.refreshAfterCheckout).toHaveBeenCalledWith(worktreePath);
      }).pipe(Effect.provide(harness.layer));
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );
});

it.live("lists project branches when a removed worktree folder keeps leftovers", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const service = yield* WorktreeMcpService.WorktreeMcpService;
    const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "mcp-list-" });
    const repo = `${tmp}/repo`;
    const outer = `${tmp}/outer`;
    const worktreePath = `${outer}/feature`;
    const run = (cwd: string, ...args: ReadonlyArray<string>) =>
      git.execute({ operation: "list-test", cwd, args });
    for (const [cwd, branch] of [
      [repo, "main"],
      [outer, "unrelated"],
    ] as const) {
      yield* fs.makeDirectory(cwd);
      yield* run(cwd, "init", "-b", branch);
      yield* run(
        cwd,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "commit",
        "--allow-empty",
        "-m",
        "base",
      );
    }
    const workspaceRoot = `${repo}/src`;
    yield* fs.makeDirectory(workspaceRoot);
    yield* run(repo, "worktree", "add", "-b", "feature", worktreePath);
    const live = yield* service.listRefs({ workspaceRoot, worktreePath });
    expect(live.refs.find((ref) => ref.current)?.name).toBe("feature");

    yield* run(repo, "worktree", "remove", worktreePath);
    yield* fs.makeDirectory(`${worktreePath}/node_modules`, { recursive: true });
    const result = yield* service.listRefs({ workspaceRoot, worktreePath });
    expect(result.refs.map((ref) => ref.name).sort()).toEqual(["feature", "main"]);

    yield* fs.makeDirectory(`${worktreePath}/.git/info`, { recursive: true });
    yield* fs.writeFileString(`${worktreePath}/.git/info/exclude`, "node_modules/\n");
    const partial = yield* service.listRefs({ workspaceRoot, worktreePath });
    expect(partial.refs.find((ref) => ref.current)?.name).toBe("main");
  }).pipe(Effect.provide(makeHarness({ realRefs: true }).layer), Effect.scoped),
);

it.live("names the blocking branch in another case when the repository ignores case", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const repo = yield* fs.makeTempDirectoryScoped({ prefix: "mcp-ignore-case-" });
    for (const args of [
      ["init", "-b", "main"],
      ["config", "core.ignoreCase", "true"],
    ])
      yield* git.execute({ operation: "ignore-case-test", cwd: repo, args });
    const harness = makeHarness({
      workspaceRoot: repo,
      git: { listLocalBranchNames: () => Effect.succeed(["main", "Feature"]) },
    });

    const exit = yield* Effect.exit(runHandoff(harness, { branch: "feature/topic" }));
    expectTypedFailure(exit, {
      code: "invalid_request",
      message: expect.stringContaining("'feature/topic' conflicts with existing branch 'Feature'"),
    });
    expect(harness.createWorktree).not.toHaveBeenCalled();
  }).pipe(
    // A second harness here would share its memoized service, and its branch list, with the one above.
    Effect.provide(
      GitVcsDriver.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "mcp-ignore-case-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    Effect.scoped,
  ),
);

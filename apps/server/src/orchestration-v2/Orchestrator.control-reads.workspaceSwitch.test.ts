import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProjectId,
  ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapter.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for metadata controls"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "control-reads-workspace-switch" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

it.effect.each([true, false])(
  "keeps workspace-switching sessions attached only when supported (%s)",
  (supported) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread:workspace-switch");
      const sessionId = ProviderSessionId.make("session:workspace-switch");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-workspace-switch"),
        threadId,
        projectId: ProjectId.make("project:workspace-switch"),
        title: "Workspace switch",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* projections.apply({
        id: EventId.make("workspace-switch:session"),
        type: "provider-session.attached",
        threadId,
        occurredAt: now,
        payload: {
          id: sessionId,
          driver: adapter.driver,
          providerInstanceId: instanceId,
          status: "ready",
          cwd: "/repo",
          model: modelSelection.model,
          capabilities: {
            ...CodexProviderCapabilities,
            sessions: {
              ...CodexProviderCapabilities.sessions,
              supportsWorkspaceSwitchInSession: supported,
            },
          },
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
      });
      for (const [index, worktreePath] of ["/repo-worktree", null].entries()) {
        const commandId = CommandId.make(`workspace-switch:${index}`);
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId,
          threadId,
          worktreePath,
        });
        assert.equal((yield* projections.getThread(threadId)).worktreePath, worktreePath);
        const sessions = (yield* projections.getThreadProviderContext(threadId)).providerSessions;
        assert.equal(sessions.length, supported ? 1 : 0);
        const effects = yield* outbox.listByCommandId(commandId);
        assert.equal(
          effects.filter((effect) => effect.request.type === "provider-session.detach").length,
          !supported && index === 0 ? 1 : 0,
        );
      }
    }).pipe(Effect.provide(layerTest)),
);

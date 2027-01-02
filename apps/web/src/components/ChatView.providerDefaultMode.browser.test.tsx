import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The app fixture replaces only the socket driver.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Its own file: the app's server config outlives a test, and these need its settings.
it.each([
  { case: "its default", pick: null, instanceId: "codex", runtimeMode: "auto-accept-edits" },
  {
    case: "the global default after switching to a provider without one",
    pick: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
    instanceId: "claudeAgent",
    runtimeMode: "full-access",
  },
])("a new draft on a provider starts in $case", async ({ pick, instanceId, runtimeMode }) => {
  using _environment = installFakeEnvironment([], {
    providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
    settings: {
      providerInstances: { codex: { driver: "codex", defaultRuntimeMode: "auto-accept-edits" } },
    },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make(`draft-provider-default-${instanceId}`);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make(`thread-provider-default-${instanceId}`),
    });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      launches.push(input);
      return Effect.never;
    },
  );
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  // The picker lists Codex once the server config, which carries the settings, has arrived.
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  if (pick !== null) {
    act(() =>
      useComposerDraftStore.getState().setModelSelection(draftId, pick, { explicit: true }),
    );
    await expect
      .element(page.getByRole("button", { name: "Claude Opus 4.6", exact: true }))
      .toBeVisible();
  }

  await userEvent.click(editor);
  await cdp().send("Input.insertText", { text: "hello" });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]).toMatchObject({ modelSelection: { instanceId }, runtimeMode });
});

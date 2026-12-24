import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import { splitSidebarDoneThreads } from "./Sidebar.doneBlock";

const localEnvironmentId = EnvironmentId.make("environment-local");

describe("splitSidebarDoneThreads", () => {
  const shell = (id: string, completedAt: string, lastVisitedAt: string | null) =>
    presentThreadShell(localEnvironmentId, {
      ...makeThreadFixture({ id: ThreadId.make(id) }).source,
      latestRunId: RunId.make(`run-${id}`),
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe(completedAt),
      lastVisitedAt: lastVisitedAt === null ? null : DateTime.makeUnsafe(lastVisitedAt),
    });
  const keyOf = (thread: { environmentId: EnvironmentId; id: ThreadId }) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const older = shell("older", "2026-06-20T01:00:00.000Z", "2026-06-20T00:00:00.000Z");
  const newer = shell("newer", "2026-06-20T02:00:00.000Z", "2026-06-20T00:00:00.000Z");
  const read = shell("read", "2026-06-20T03:00:00.000Z", "2026-06-20T04:00:00.000Z");

  const select = (routeKey: string | null, keepRoute: boolean) =>
    splitSidebarDoneThreads([older, read, newer], {
      unseenKeys: new Set([older, read, newer].filter(hasUnseenCompletion).map(keyOf)),
      routeKey,
      keepRoute,
    }).done.map((thread) => thread.id);

  it("lists unread finished threads, newest completion first", () => {
    expect(select(null, false)).toEqual(["newer", "older"]);
  });

  it("leaves out the open thread unless it was opened from the list", () => {
    expect(select(keyOf(newer), false)).toEqual(["older"]);
    expect(select(keyOf(read), true)).toEqual(["read", "newer", "older"]);
  });
});

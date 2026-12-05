/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { useUiStateStore } from "../uiStateStore";
import { resolveThreadLastVisitedAt } from "./Sidebar.logic";

function threadShellKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/**
 * Splits off finished threads the user has not opened since, newest completion first. The open
 * thread is left out unless `keepRoute`: it was opened from the list and is still on that run.
 */
export function splitSidebarDoneThreads<
  T extends Pick<EnvironmentThreadShell, "latestRun" | "environmentId" | "id">,
>(
  threads: readonly T[],
  input: {
    readonly unseenKeys: ReadonlySet<string>;
    readonly routeKey: string | null;
    readonly keepRoute: boolean;
  },
): { readonly done: T[]; readonly rest: T[] } {
  const done: T[] = [];
  const rest: T[] = [];
  for (const thread of threads) {
    const key = threadShellKey(thread);
    const listed = key === input.routeKey ? input.keepRoute : input.unseenKeys.has(key);
    (listed ? done : rest).push(thread);
  }
  const completedAtMs = (thread: T) => Date.parse(thread.latestRun?.completedAt ?? "") || 0;
  done.sort((left, right) => completedAtMs(right) - completedAtMs(left));
  return { done, rest };
}

export function useSidebarDoneBlock(
  threads: readonly EnvironmentThreadShell[],
  routeThreadKey: string | null,
) {
  // Shallow-compared keys, so visit timestamps that advance while streaming rerender only on change.
  const unseenKeys = new Set(
    useUiStateStore(
      useShallow((store) =>
        threads
          .filter((thread) =>
            hasUnseenCompletion({
              ...thread,
              lastVisitedAt: resolveThreadLastVisitedAt(
                thread.lastVisitedAt,
                store.threadLastVisitedAtById[threadShellKey(thread)],
              ),
            }),
          )
          .map(threadShellKey),
      ),
    ),
  );
  // Only navigating into a listed thread keeps it, and only until its next run starts.
  const routeThread =
    routeThreadKey === null
      ? undefined
      : threads.find((thread) => threadShellKey(thread) === routeThreadKey);
  const [keptRoute, setKeptRoute] = useState({
    routeKey: routeThreadKey,
    keepRunId: null as string | null,
  });
  const routeRunId = routeThread?.latestRun?.runId ?? null;
  // Leaving the active list or starting a run releases the thread for good.
  const keepRunId =
    keptRoute.routeKey === routeThreadKey
      ? keptRoute.keepRunId === routeRunId
        ? keptRoute.keepRunId
        : null
      : routeThreadKey !== null && unseenKeys.has(routeThreadKey)
        ? routeRunId
        : null;
  if (keptRoute.routeKey !== routeThreadKey || keptRoute.keepRunId !== keepRunId) {
    setKeptRoute({ routeKey: routeThreadKey, keepRunId });
  }
  const { done: doneThreads, rest: activeThreads } = splitSidebarDoneThreads(threads, {
    unseenKeys,
    routeKey: routeThreadKey,
    keepRoute: keepRunId !== null,
  });
  return { activeThreads, doneThreads };
}

export function sidebarDoneBlockItems(
  doneThreads: readonly EnvironmentThreadShell[],
  renderThreadRow: (thread: EnvironmentThreadShell) => ReactNode,
): ReactNode[] {
  if (doneThreads.length === 0) return [];
  return [
    <li
      key="done-header"
      data-thread-selection-safe
      data-testid="sidebar-done-header"
      className="list-none px-2.5 pt-1 pb-0.5 text-xs font-medium text-sidebar-muted-foreground"
    >
      Done · {doneThreads.length}
    </li>,
    ...doneThreads.map((thread) => renderThreadRow(thread)),
    <li
      key="done-divider"
      aria-hidden
      className="mx-2.5 my-1.5 h-px list-none bg-sidebar-border"
    />,
  ];
}

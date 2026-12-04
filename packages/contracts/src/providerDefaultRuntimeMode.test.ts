import { describe, expect, it } from "vite-plus/test";

import type { ManagedPolicySummary } from "./managedPolicy.ts";
import { newThreadDefaultRuntimeMode } from "./providerDefaultRuntimeMode.ts";
import { ProviderDriverKind } from "./providerInstance.ts";

const codex = ProviderDriverKind.make("codex");
const providerInstances = {
  refuseless: { driver: codex, defaultRuntimeMode: "auto-accept-edits" as const },
  plain: { driver: codex },
};
const supervised: ManagedPolicySummary = {
  organization: "Acme",
  lockedSettings: [],
  limits: { maxRuntimeMode: "approval-required" },
};

describe("newThreadDefaultRuntimeMode", () => {
  it.each([
    ["refuseless", undefined, "auto-accept-edits"],
    ["plain", undefined, "full-access"],
    [null, undefined, "full-access"],
    ["missing", undefined, "full-access"],
    ["refuseless", supervised, "approval-required"],
  ] as const)("instance %s under policy %o starts in %s", (instanceId, managedPolicy, expected) => {
    expect(
      newThreadDefaultRuntimeMode({
        providerInstances,
        instanceId,
        projectDefault: "full-access",
        managedPolicy,
      }),
    ).toBe(expected);
  });
});

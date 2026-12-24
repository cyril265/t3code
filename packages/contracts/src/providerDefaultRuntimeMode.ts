import { clampManagedRuntimeMode, type ManagedPolicySummary } from "./managedPolicy.ts";
import type { ProviderInstanceConfig } from "./providerInstance.ts";
import type { RuntimeMode } from "./providerPolicy.ts";

/**
 * The mode a new thread on `instanceId` starts in before the user picks one: the instance's
 * `defaultRuntimeMode`, capped at the managed ceiling, else the project's default.
 */
export function newThreadDefaultRuntimeMode(input: {
  readonly providerInstances: Readonly<Record<string, ProviderInstanceConfig>>;
  readonly instanceId: string | null | undefined;
  readonly projectDefault: RuntimeMode;
  readonly managedPolicy: ManagedPolicySummary | undefined;
}): RuntimeMode {
  const providerDefault =
    input.instanceId == null
      ? undefined
      : input.providerInstances[input.instanceId]?.defaultRuntimeMode;
  return (
    (providerDefault === undefined
      ? undefined
      : clampManagedRuntimeMode(input.managedPolicy, providerDefault)) ?? input.projectDefault
  );
}

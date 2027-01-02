import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { newThreadDefaultRuntimeMode } from "@t3tools/contracts/providerDefaultRuntimeMode";
import { type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useManagedPolicy } from "../../state/managedPolicy";

/** The mode a new thread starts in: its provider instance's default, else the project's. */
export function useNewThreadDefaultRuntimeModeFor(environmentId: EnvironmentId) {
  const settings = useEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  return (instanceId: ProviderInstanceId | null | undefined, projectId: ProjectId | null) =>
    newThreadDefaultRuntimeMode({
      providerInstances: settings.providerInstances,
      instanceId,
      projectDefault: resolveProjectSettings(settings, projectId).settings.defaultRuntimeMode,
      managedPolicy,
    });
}

/** A multiple-model send from a draft with no picked mode starts each thread in its own default. */
export function useFanoutRuntimeModeFor(input: {
  readonly environmentId: EnvironmentId;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly fromDraft: boolean;
  readonly runtimeMode: RuntimeMode;
}) {
  const newThreadDefaultRuntimeModeFor = useNewThreadDefaultRuntimeModeFor(input.environmentId);
  return (instanceId: ProviderInstanceId, projectId: ProjectId) => {
    const picked = useComposerDraftStore
      .getState()
      .getComposerDraft(input.composerDraftTarget)?.runtimeMode;
    return !input.fromDraft || picked
      ? input.runtimeMode
      : newThreadDefaultRuntimeModeFor(instanceId, projectId);
  };
}

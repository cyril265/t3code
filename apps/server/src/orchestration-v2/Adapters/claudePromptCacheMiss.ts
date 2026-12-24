import {
  resolveClaudeReportedModelSlug,
  type ClaudeModelCatalog,
} from "../../provider/ClaudeModelCatalog.ts";

export function recordClaudeRequestModel(
  context: { executedModel: string | undefined },
  modelCatalog: ClaudeModelCatalog,
  model: string | undefined,
): void {
  // The request's first usage sample must name its model, or a switch reads as an unexpected cache miss.
  if (model && model !== "<synthetic>") {
    context.executedModel = resolveClaudeReportedModelSlug(modelCatalog, model);
  }
}

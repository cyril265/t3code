import type { AcpToolCallState } from "@t3tools/provider-acp/server/runtimeModel";
import * as Predicate from "effect/Predicate";

export const ANTIGRAVITY_T3_MCP_SERVER = "t3-code";
const EAGER_T3_MCP_TITLE = /^Run mcp_t3-code_(?<tool>[A-Za-z0-9_]+)$/;

/**
 * agy runs T3 tools it loaded on demand through `call_mcp_tool`, and eager ones as
 * `mcp_t3-code_<tool>` with an added `toolSummary` argument. Neither names its server in `_meta`.
 */
function antigravityT3McpCall(
  toolCall: AcpToolCallState,
): { readonly tool: string; readonly input: Record<string, unknown> } | undefined {
  const rawInput = Predicate.isObject(toolCall.data.rawInput) ? toolCall.data.rawInput : undefined;
  if (
    rawInput?.ServerName === ANTIGRAVITY_T3_MCP_SERVER &&
    typeof rawInput.ToolName === "string" &&
    rawInput.ToolName.length > 0
  ) {
    // The shared ACP adapter resolves the tool_call proxy from its full envelope.
    if (rawInput.ToolName === "tool_call") return undefined;
    return {
      tool: rawInput.ToolName,
      input: Predicate.isObject(rawInput.Arguments) ? rawInput.Arguments : {},
    };
  }
  const tool =
    toolCall.title === undefined
      ? undefined
      : EAGER_T3_MCP_TITLE.exec(toolCall.title)?.groups?.tool;
  if (tool === undefined) return undefined;
  const { toolSummary: _toolSummary, ...input } = rawInput ?? {};
  return { tool, input };
}

export function normalizeAntigravityT3McpCall(
  toolCall: AcpToolCallState,
  data: Record<string, unknown>,
  boundText: (text: string) => string,
): AcpToolCallState | undefined {
  const t3Call = antigravityT3McpCall({ ...toolCall, data });
  if (t3Call === undefined) return undefined;
  return {
    ...toolCall,
    kind: "other",
    ...(toolCall.title !== undefined ? { title: boundText(toolCall.title) } : {}),
    data: {
      ...data,
      kind: "other",
      rawInput: t3Call.input,
      meta: {
        ...(Predicate.isObject(data.meta) ? data.meta : {}),
        serverId: ANTIGRAVITY_T3_MCP_SERVER,
        toolName: t3Call.tool,
      },
    },
  };
}

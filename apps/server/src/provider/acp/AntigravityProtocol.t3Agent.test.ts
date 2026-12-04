import { describe, expect, it } from "vite-plus/test";
import type * as EffectAcpSchema from "effect-acp/compat";

import {
  normalizeAntigravitySessionUpdate,
  normalizeAntigravityToolCall,
} from "./AntigravityProtocol.ts";
import {
  extractMcpToolCallIdentity,
  parseSessionUpdateEvent,
} from "@t3tools/provider-acp/server/runtimeModel";

function parseToolUpdate(notification: EffectAcpSchema.SessionNotification) {
  const result = parseSessionUpdateEvent(normalizeAntigravitySessionUpdate(notification));
  const event = result.events[0];
  if (event?._tag !== "ToolCallUpdated") {
    throw new Error("Expected a tool update.");
  }
  return event;
}

describe("Antigravity tool results", () => {
  it("projects T3 tools agy loaded eagerly or on demand as T3 MCP calls with their own input", () => {
    const toolUpdate = (toolCallId: string, title: string, kind: string, rawInput: unknown) =>
      normalizeAntigravityToolCall(
        parseToolUpdate({
          sessionId: "session-1",
          update: {
            sessionUpdate: "tool_call",
            toolCallId,
            title,
            kind,
            status: "in_progress",
            rawInput,
          },
        } as EffectAcpSchema.SessionNotification).toolCall,
      );
    const onDemand = toolUpdate("lazy", "MCP Tool t3_thread_wait", "execute", {
      Arguments: { threadIds: ["thread-1"] },
      ServerName: "t3-code",
      ToolName: "t3_thread_wait",
    });
    const foreign = toolUpdate("foreign", "MCP Tool ping_probe", "execute", {
      Arguments: {},
      ServerName: "fake",
      ToolName: "ping_probe",
    });
    const eager = toolUpdate("eager", "Run mcp_t3-code_delegate_task", "other", {
      mode: "wait",
      task: "Review the diff",
      toolSummary: "Delegate a review",
    });

    expect(extractMcpToolCallIdentity(onDemand)).toEqual({
      server: "t3-code",
      tool: "t3_thread_wait",
    });
    expect(onDemand).toMatchObject({
      kind: "other",
      data: { rawInput: { threadIds: ["thread-1"] } },
    });
    expect(extractMcpToolCallIdentity(eager)).toEqual({ server: "t3-code", tool: "delegate_task" });
    expect(eager.data.rawInput).toEqual({ mode: "wait", task: "Review the diff" });
    expect(extractMcpToolCallIdentity(foreign)).toMatchObject({
      server: "fake",
      tool: "ping_probe",
    });
  });
});

import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  ChangeWorkingDirectoryMcpInput,
  ChangeWorkingDirectoryMcpResult,
  WorktreeMcpFailure,
} from "@t3tools/contracts/worktreeMcp";
import * as Schema from "effect/Schema";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as WorktreeMcpService from "../../WorktreeMcpService.ts";

export const ChangeWorkingDirectoryTool = Tool.make("t3_change_working_directory", {
  description:
    "Change THIS thread's working directory to any existing directory, Git or not, keeping this conversation. Relative paths use the current directory; ~ is home; path null restores the project directory. Call last and end your turn; the next turn runs there. `continuationPrompt` resumes automatically; omitted, the thread waits. Files stay in place.",
  parameters: ChangeWorkingDirectoryMcpInput,
  success: ChangeWorkingDirectoryMcpResult,
  failure: Schema.Union([WorktreeMcpFailure, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    WorktreeMcpService.WorktreeMcpService,
  ],
})
  .annotate(Tool.Title, "Change working directory")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

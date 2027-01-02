import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import { EXTERNAL_WAIT_TOOL_NAME, ExternalWaitReportResult } from "@t3tools/contracts/externalWait";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { projectLocationFlags } from "./config.ts";
import type { printJson, reportThreadErrors, ThreadUsageError, withThreadTools } from "./thread.ts";

export const threadSendModeFlag = Flag.Literals("mode", ["queue", "auto", "steer"]).pipe(
  Flag.withDescription(
    "queue waits for the current turn; steer adds to it; auto steers a busy thread.",
  ),
  Flag.withDefault("queue"),
);

export const makeThreadWaitStatusCommand = (cli: {
  readonly thread: Argument.Argument<string>;
  readonly decodeThreadId: (value: string) => Effect.Effect<ThreadId, ThreadUsageError>;
  readonly printJson: typeof printJson;
  readonly reportThreadErrors: typeof reportThreadErrors;
  readonly withThreadTools: typeof withThreadTools;
}) =>
  Command.make("wait-status", {
    ...projectLocationFlags,
    thread: cli.thread,
    waitId: Argument.String("wait-id").pipe(Argument.withDescription("Stable id of this wait.")),
    label: Argument.String("label").pipe(Argument.withDescription("Shown on the thread.")),
    detail: Flag.String("detail").pipe(
      Flag.withDescription("Latest output line, shown after the label."),
      Flag.optional,
    ),
    finished: Flag.Boolean("finished").pipe(
      Flag.withDescription("The wait ended; remove it from the thread."),
      Flag.withDefault(false),
    ),
    pid: Flag.Int("pid").pipe(
      Flag.withDescription("The script's process, which Stop sends SIGTERM."),
      Flag.optional,
    ),
  }).pipe(
    Command.withDescription(
      "Show a running wait on a thread, for wait scripts. Report at least every 30 seconds. Prints whether Stop was pressed.",
    ),
    Command.withHandler((flags) =>
      Effect.gen(function* () {
        const threadId = yield* cli.decodeThreadId(flags.thread);
        yield* cli.withThreadTools(
          { ...flags, json: true },
          Effect.fn("cli.thread.waitStatus")(function* (tools) {
            const result = yield* tools.call(
              EXTERNAL_WAIT_TOOL_NAME,
              {
                threadId,
                waitId: flags.waitId,
                label: flags.label,
                // Undefined fields drop out of the JSON arguments.
                detail: Option.getOrUndefined(flags.detail),
                pid: Option.getOrUndefined(flags.pid),
                finished: flags.finished,
              },
              ExternalWaitReportResult,
            );
            yield* cli.printJson(result);
          }),
        );
      }).pipe(cli.reportThreadErrors),
    ),
  );

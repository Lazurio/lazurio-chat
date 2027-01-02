import { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpThreadListResult,
  OrchestratorMcpThreadReadResult,
} from "@t3tools/contracts/orchestratorMcp";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { projectLocationFlags } from "../cli/config.ts";
import { reportThreadErrors, type ThreadTools, withThreadTools } from "../cli/thread.ts";

const RequestIds = Schema.Struct({ requestIds: Schema.Array(RuntimeRequestId) });
const Questions = Schema.Struct({ questions: Schema.Array(Schema.Unknown) });
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The questions that threads wait on, in the fields of the earlier Chat's `t3 request list`. */
export const pendingQuestions = Effect.fn("cli.request.pendingQuestions")(function* (
  tools: ThreadTools,
) {
  const requests: Array<{
    readonly requestId: RuntimeRequestId;
    readonly threadId: string;
    readonly projectId: string | undefined;
    readonly threadTitle: string;
    readonly type: "question";
    readonly kind: "user_input";
    readonly questions: ReadonlyArray<unknown>;
  }> = [];
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: OrchestratorMcpThreadListResult = yield* tools.call(
      "t3_thread_list",
      { allProjects: true, includeSubagents: true, limit: 100, cursor },
      OrchestratorMcpThreadListResult,
    );
    for (const { threadId, projectId, title, waitingForInput } of page.threads) {
      if (waitingForInput !== true) continue;
      const { requestIds } = yield* tools.call(
        "t3_pending_request",
        { action: "list", threadId },
        RequestIds,
      );
      for (const requestId of requestIds) {
        const { questions } = yield* tools.call(
          "t3_pending_request",
          { action: "read", threadId, requestId },
          Questions,
        );
        requests.push({
          requestId,
          threadId,
          projectId,
          threadTitle: title,
          type: "question",
          kind: "user_input",
          questions,
        });
      }
    }
    cursor = page.nextCursor;
  }
  return requests;
});

const list = Command.make("list", {
  ...projectLocationFlags,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print JSON instead of text."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("List the questions that threads wait on."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.request.list")(function* (tools) {
        const requests = yield* pendingQuestions(tools);
        if (flags.json) return yield* Console.log(encodeJson({ requests }));
        if (requests.length === 0) return yield* Console.log("No thread waits on an answer.");
        for (const { requestId, threadId, threadTitle } of requests) {
          yield* Console.log(`question ${requestId} in ${threadId} (${threadTitle})`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

/** One thread's state and the end of the list, as the Platform reads them of the earlier Chat. */
export const eventsCommand = Command.make("events", {
  ...projectLocationFlags,
  thread: Flag.String("thread").pipe(Flag.withDescription("The thread whose state to print.")),
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Accepted for scripts; the output is always JSON lines."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Print a thread's state as a JSON line, then a synced line."),
  Command.withHandler((flags) =>
    withThreadTools(
      { ...flags, json: true },
      Effect.fn("cli.events")(function* (tools) {
        const { thread } = yield* tools.call(
          "t3_thread_read",
          { threadId: flags.thread, limit: 1, runLimit: 1 },
          OrchestratorMcpThreadReadResult,
        );
        const { threadId, projectId, title, status } = thread;
        yield* Console.log(encodeJson({ kind: "thread", threadId, projectId, title, status }));
        yield* Console.log(encodeJson({ kind: "synced" }));
      }),
    ).pipe(reportThreadErrors),
  ),
);

export const requestCommand = Command.make("request").pipe(
  Command.withDescription("Read what threads wait on."),
  Command.withSubcommands([list]),
);

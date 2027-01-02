import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ThreadTools } from "../cli/thread.ts";
import { clientRequestNamespace, SCRIPT_SEND_LABEL } from "./scriptSend.ts";
import { pendingQuestions } from "./request.ts";

const row = (threadId: string, waitingForInput?: boolean) => ({
  threadId,
  projectId: "project-1",
  title: `Title of ${threadId}`,
  ...(waitingForInput === undefined ? {} : { waitingForInput }),
});

it.effect("lists the questions of waiting threads from every page and asks no other thread", () =>
  Effect.gen(function* () {
    const asked: Array<unknown> = [];
    const tools: ThreadTools = {
      call: (tool, args, schema) => {
        const input = args as { action?: string; threadId?: string; cursor?: number };
        if (tool === "t3_pending_request") asked.push([input.action, input.threadId]);
        const answer =
          tool === "t3_thread_list"
            ? input.cursor === 0
              ? { threads: [row("busy"), row("first", true)], nextCursor: 100 }
              : { threads: [row("second", true)], nextCursor: null }
            : input.action === "list"
              ? { requestIds: [`request-${input.threadId}`] }
              : { questions: [{ id: "color" }] };
        // The list's other fields are of no matter here.
        return tool === "t3_thread_list"
          ? Effect.succeed(answer as never)
          : Schema.decodeUnknownEffect(schema)(answer as unknown).pipe(Effect.orDie);
      },
    };
    const requests = yield* pendingQuestions(tools);
    assert.deepEqual(
      requests.map(({ requestId, threadId, threadTitle, type }) => [
        requestId,
        threadId,
        threadTitle,
        type,
      ]),
      [
        ["request-first", "first", "Title of first", "question"],
        ["request-second", "second", "Title of second", "question"],
      ],
    );
    assert.deepEqual(asked, [
      ["list", "first"],
      ["read", "first"],
      ["list", "second"],
      ["read", "second"],
    ]);
  }),
);

it("shares one namespace among keyed sends and with no linked environment", () => {
  const client = { sessionId: "session-1", label: SCRIPT_SEND_LABEL, peerLink: false };
  assert.equal(clientRequestNamespace(client), "lazurio:agent-cli");
  assert.equal(clientRequestNamespace({ ...client, peerLink: true }), "client:session-1");
  assert.equal(clientRequestNamespace({ ...client, label: "t3 thread cli" }), "client:session-1");
});

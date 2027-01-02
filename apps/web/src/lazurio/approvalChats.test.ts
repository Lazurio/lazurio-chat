import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";

import { chatsThatAsk } from "./approvalChats";

const AT = "2026-12-31T10:00:00.000Z";
const LATER = "2026-12-31T11:00:00.000Z";
type Asked = Parameters<typeof chatsThatAsk>[0][number]["source"]["pendingRuntimeRequest"];
const chat = (name: string, kind: NonNullable<Asked>["kind"] | null, userOnly = false) => ({
  id: ThreadId.make(name),
  environmentId: EnvironmentId.make("env"),
  title: name,
  source: {
    pendingRuntimeRequest:
      kind === null
        ? null
        : {
            id: RuntimeRequestId.make(`${name}-request`),
            kind,
            createdAt: DateTime.makeUnsafe(LATER),
            ...(userOnly ? { userOnly } : {}),
          },
  },
});
const asking = (...times: ReadonlyArray<string>) =>
  ({
    approvals: [],
    userInputs: times.map((createdAt) => ({
      requestId: RuntimeRequestId.make(createdAt),
      createdAt,
      questions: [],
      responseCapability: "live" as const,
      dismissible: false,
    })),
  }) satisfies PendingThreadRequests;

it("takes a question from the summary and reads only the Chats whose summary may hide one", () => {
  const requests: Record<string, PendingThreadRequests> = {
    permission: asking(),
    both: asking(AT),
    secret: asking(AT, LATER),
  };
  const read = vi.fn(({ threadId }: { threadId: string }) => requests[threadId] ?? null);
  const rows = chatsThatAsk(
    [
      chat("quiet", null),
      chat("question", "user_input"),
      chat("permission", "command"),
      chat("both", "command"),
      chat("secret", "user_input", true),
      chat("loading", "file-change"),
    ],
    read,
  );
  expect(rows.map(({ title, createdAt }) => [title, createdAt])).toEqual([
    ["question", LATER],
    ["both", AT],
    ["secret", LATER],
  ]);
  expect(read.mock.calls.map(([{ threadId }]) => threadId)).toEqual([
    "permission",
    "both",
    "secret",
    "loading",
  ]);
});

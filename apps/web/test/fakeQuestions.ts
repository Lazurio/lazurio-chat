import {
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { type FakeThread, threadWithHistory } from "./fakeEnvironment";

type Questions = ReadonlyArray<Partial<OrchestrationV2UserInputQuestion> & { question: string }>;

/** What a thread waits for: questions asked at once, a permission, or a card for a secret. */
export type Waits = { readonly id: string } & (
  | { readonly questions: Questions; readonly live?: boolean }
  | { readonly needs: "permission" | "secret" }
);

const NODE = NodeId.make("node");
const LIVE = {
  type: "live",
  providerSessionId: ProviderSessionId.make("session"),
} as const;

export const option = (label: string, description = label) => ({ label, description });

/**
 * A thread that waits for all of `waits`, asked one after another from `minutesAgo`. Like the
 * server, its summary names one of them: a permission first, then the card, then the last question.
 */
export function threadThatWaits(
  name: string,
  waits: ReadonlyArray<Waits>,
  minutesAgo = 5,
): FakeThread {
  const thread = threadWithHistory(name, 1);
  const at = (index: number) =>
    DateTime.makeUnsafe(Date.now() - minutesAgo * 60_000 + index * 1_000);
  const requests = waits.flatMap((wait, index): OrchestrationV2RuntimeRequest[] =>
    "needs" in wait && wait.needs === "secret"
      ? []
      : [
          {
            id: RuntimeRequestId.make(wait.id),
            nodeId: NODE,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "needs" in wait ? "command" : "user_input",
            status: "pending",
            responseCapability:
              "live" in wait && wait.live === false
                ? { type: "not_resumable", reason: "The run has ended." }
                : LIVE,
            createdAt: at(index),
            resolvedAt: null,
          },
        ],
  );
  const items = waits.flatMap((wait, index): OrchestrationV2TurnItem[] =>
    "needs" in wait
      ? []
      : [
          {
            id: TurnItemId.make(`${wait.id}-item`),
            threadId: thread.id,
            runId: RunId.make(`${name}-run-0`),
            nodeId: NODE,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 10 + index,
            status: "waiting",
            title: null,
            startedAt: at(index),
            completedAt: null,
            updatedAt: at(index),
            type: "user_input_request",
            requestId: RuntimeRequestId.make(wait.id),
            questions: wait.questions.map((question, position) => ({
              id: `q${position}`,
              header: "Question",
              options: [],
              ...question,
            })),
          },
        ],
  );
  const last = (test: (wait: Waits) => boolean) => {
    const index = waits.findLastIndex(test);
    return index < 0 ? undefined : { id: waits[index]!.id, createdAt: at(index), blocking: true };
  };
  const permission = last((wait) => "needs" in wait && wait.needs === "permission");
  const secret = last((wait) => "needs" in wait && wait.needs === "secret");
  const question = last((wait) => "questions" in wait);
  const summary = permission
    ? { ...permission, kind: "command" as const }
    : secret
      ? { ...secret, kind: "user_input" as const, userOnly: true }
      : question && { ...question, kind: "user_input" as const };
  return {
    ...thread,
    items: [...thread.items, ...items],
    runtimeRequests: requests,
    shell: {
      pendingRuntimeRequest:
        summary === undefined ? null : { ...summary, id: RuntimeRequestId.make(summary.id) },
    },
  };
}

import { assert, it } from "@effect/vitest";
import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { FIRST_WAIT_MS, makeQuestionWaits, type WaitResult } from "./earlierQuestions.ts";

const box = EnvironmentId.make("box");
const question = RuntimeRequestId.make("question-1");
const other = RuntimeRequestId.make("question-2");
const waited = {
  threadId: ThreadId.make("thread-1"),
  runId: RunId.make("run-1"),
  status: "waiting",
  timedOut: false,
} as const;
const LONG_MS = 600_000;

/** Answers the waits in turn and keeps what each was asked with. */
const environment = (answers: ReadonlyArray<typeof WaitResult.Type | { refused: string }>) => {
  const asked: Array<unknown> = [];
  const wait = makeQuestionWaits();
  return {
    asked,
    wait: (known: ReadonlyArray<RuntimeRequestId> = []) =>
      wait(box, LONG_MS, known, (input) => {
        asked.push(input);
        const answer = answers[asked.length - 1]!;
        return "refused" in answer
          ? Effect.fail({ message: answer.refused })
          : Effect.succeed(answer);
      }),
  };
};
const timedOut = { ...waited, timedOut: true };

it.effect("hears the questions of a thread in the earlier Chat, once for each change", () =>
  Effect.gen(function* () {
    const { asked, wait } = environment([
      timedOut,
      { ...waited, pendingQuestionIds: [question] },
      { ...timedOut, pendingQuestionIds: [question] },
      { ...waited, pendingQuestionIds: [other] },
      { ...waited, pendingQuestionIds: [] },
    ]);
    assert.deepEqual(yield* wait(), timedOut);
    assert.deepEqual((yield* wait()).pendingQuestionRequestIds, [question]);
    assert.deepEqual(yield* wait([question]), timedOut);
    assert.deepEqual((yield* wait([question])).pendingQuestionRequestIds, [other]);
    assert.deepEqual((yield* wait([other])).pendingQuestionRequestIds, []);
    assert.deepEqual(asked.slice(0, 3), [
      { timeoutMs: FIRST_WAIT_MS },
      { timeoutMs: LONG_MS, untilQuestion: true, knownQuestionIds: [] },
      { timeoutMs: LONG_MS, untilQuestion: true, knownQuestionIds: [question] },
    ]);
  }),
);

it.effect("asks this Chat plainly again once it refused the earlier members", () =>
  Effect.gen(function* () {
    const refused = `Invalid parameters for tool 't3_thread_wait': Unknown arguments "untilQuestion", "knownQuestionIds".`;
    const own = { ...waited, pendingQuestionRequestIds: [question] };
    const { asked, wait } = environment([timedOut, { refused }, own, timedOut]);
    yield* wait();
    assert.deepEqual(yield* wait(), own);
    yield* wait([question]);
    const plain = { timeoutMs: LONG_MS };
    assert.deepEqual(asked.slice(2), [plain, plain]);
  }),
);

it.effect("passes any other failure on", () =>
  Effect.gen(function* () {
    const { asked, wait } = environment([timedOut, { refused: "The environment is unreachable." }]);
    yield* wait();
    assert.equal((yield* Effect.flip(wait())).message, "The environment is unreachable.");
    assert.lengthOf(asked, 2);
  }),
);

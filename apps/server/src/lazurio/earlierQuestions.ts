import { type EnvironmentId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpThreadWaitInput,
  OrchestratorMcpThreadWaitResult,
} from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

/**
 * The earlier Lazurio Chat names a waiting thread's questions in its own members of `t3_thread_wait`,
 * and knows no question cursor. This Chat refuses a member it does not know, so an Environment that
 * refused the earlier members once is not sent them again.
 */
export const WaitInput = OrchestratorMcpThreadWaitInput.mapFields(
  Struct.assign({
    untilQuestion: Schema.optional(Schema.Boolean),
    knownQuestionIds: Schema.optional(Schema.Array(RuntimeRequestId)),
  }),
);
export const WaitResult = OrchestratorMcpThreadWaitResult.mapFields(
  Struct.assign({ pendingQuestionIds: Schema.optional(Schema.Array(RuntimeRequestId)) }),
);

/** The first wait in an Environment, so a question from the earlier Chat is late only this much. */
export const FIRST_WAIT_MS = 30_000;

/** The result in this Chat's words: the questions only when they are not the ones already known. */
const inOurWords = (
  { pendingQuestionIds, ...result }: typeof WaitResult.Type,
  known: ReadonlyArray<RuntimeRequestId>,
): OrchestratorMcpThreadWaitResult =>
  result.pendingQuestionRequestIds !== undefined ||
  pendingQuestionIds === undefined ||
  (pendingQuestionIds.length === known.length &&
    pendingQuestionIds.every((id) => known.includes(id)))
    ? result
    : { ...result, pendingQuestionRequestIds: pendingQuestionIds };

/** Whether an Environment refused a wait because of the earlier Chat's members. Nothing ran there. */
const refusedEarlierMembers = (error: { readonly message: string }) =>
  error.message.includes("Unknown arguments") && error.message.includes('"untilQuestion"');

/**
 * Waits that also end on a question in the earlier Chat. Its members are tried only after a wait
 * ran out of time, so between two Chats of this kind a question never costs a second call.
 */
export const makeQuestionWaits = () => {
  const takesEarlierMembers = new Map<EnvironmentId, boolean>();
  return <E extends { readonly message: string }, R>(
    environmentId: EnvironmentId,
    timeoutMs: number,
    known: ReadonlyArray<RuntimeRequestId>,
    send: (
      input: Pick<typeof WaitInput.Type, "timeoutMs" | "untilQuestion" | "knownQuestionIds">,
    ) => Effect.Effect<typeof WaitResult.Type, E, R>,
  ): Effect.Effect<OrchestratorMcpThreadWaitResult, E, R> => {
    const takes = takesEarlierMembers.get(environmentId);
    if (takes === undefined) {
      return send({ timeoutMs: Math.min(timeoutMs, FIRST_WAIT_MS) }).pipe(
        Effect.tap(({ timedOut }) =>
          Effect.sync(() => timedOut && takesEarlierMembers.set(environmentId, true)),
        ),
      );
    }
    if (!takes) return send({ timeoutMs });
    return send({ timeoutMs, untilQuestion: true, knownQuestionIds: known }).pipe(
      Effect.map((result) => inOurWords(result, known)),
      Effect.catchIf(refusedEarlierMembers, () => {
        takesEarlierMembers.set(environmentId, false);
        return send({ timeoutMs });
      }),
    );
  };
};

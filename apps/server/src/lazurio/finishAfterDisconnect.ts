import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as RpcSchema from "effect/rpc/RpcSchema";

/** Cancel in the interface aborts the request; a closed connection interrupts it without this mark. */
const isCancelled = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Exit.isFailure(exit) &&
  exit.cause.reasons.some(
    (reason) => reason._tag === "Interrupt" && reason.annotations.has(RpcSchema.ClientAbort.key),
  );

/**
 * Lets a command finish when its connection closes, which a Lazurio Environment's gateway does
 * every three minutes. Effect RPC would interrupt it: a commit without its push.
 */
export const finishAfterDisconnect = <A, E, R>(
  command: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, R> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const progress = yield* Queue.make<A, E | Cause.Done>();
      const running = yield* Stream.runIntoQueue(command, progress).pipe(Effect.forkDetach);
      return Stream.fromQueue(progress).pipe(
        Stream.onExit((exit) =>
          isCancelled(exit) ? Fiber.interrupt(running) : Queue.shutdown(progress),
        ),
      );
    }),
  );

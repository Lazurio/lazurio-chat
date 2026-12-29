import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Headers from "effect/http/Headers";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcServer from "effect/rpc/RpcServer";

import { finishAfterDisconnect } from "./finishAfterDisconnect.ts";

const requestId = RpcMessage.RequestId("commit-push");

/** A commit that is done and a push that waits, behind a real RPC server with one client. */
const startPush = Effect.fn(function* (output: ReadonlyArray<string> = ["pushed"]) {
  const pushing = yield* Deferred.make<void>();
  const remote = yield* Deferred.make<void>();
  const outcome = yield* Deferred.make<"pushed" | "stopped">();
  const responses = yield* Queue.unbounded<RpcMessage.FromServer<Rpc.Any>["_tag"]>();
  const group = RpcGroup.make(
    Rpc.make("commitPush", { success: Schema.String, error: Schema.String, stream: true }),
  );
  const server = yield* RpcServer.makeNoSerialization(group, {
    onFromServer: (response) => Queue.offer(responses, response._tag),
  }).pipe(
    Effect.provide(
      group.toLayer({
        commitPush: () =>
          Stream.callback<string>(
            (queue) =>
              Queue.offer(queue, "committed").pipe(
                Effect.andThen(Deferred.succeed(pushing, undefined)),
                Effect.andThen(Deferred.await(remote)),
                Effect.andThen(Queue.offerAll(queue, output)),
                Effect.andThen(Deferred.succeed(outcome, "pushed")),
                Effect.onInterrupt(() => Deferred.succeed(outcome, "stopped")),
                Effect.andThen(Queue.end(queue)),
              ),
            { bufferSize: 1 },
          ).pipe(finishAfterDisconnect),
      }),
    ),
  );
  yield* server.write(0, {
    _tag: "Request",
    id: requestId,
    tag: "commitPush",
    payload: undefined,
    headers: Headers.empty,
  });
  yield* Deferred.await(pushing);
  assert.equal(yield* Queue.take(responses), "Chunk");
  return { server, remote, outcome, responses };
});

describe("finishAfterDisconnect", () => {
  it.effect("finishes the push when the connection closes", () =>
    Effect.gen(function* () {
      // Longer than the buffer: the output of a push that nobody watches must not hold it up.
      const { server, remote, outcome } = yield* startPush(["counting", "writing", "pushed"]);
      yield* server.disconnect(0);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(remote, undefined);
      assert.equal(yield* Deferred.await(outcome), "pushed");
    }).pipe(Effect.scoped),
  );

  it.effect("stops the push when the person cancels it", () =>
    Effect.gen(function* () {
      const { server, outcome } = yield* startPush();
      yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
      assert.equal(yield* Deferred.await(outcome), "stopped");
    }).pipe(Effect.scoped),
  );

  it.effect("passes the result to a client that stays connected", () =>
    Effect.gen(function* () {
      const { server, remote, responses } = yield* startPush();
      yield* server.write(0, { _tag: "Ack", requestId });
      yield* Deferred.succeed(remote, undefined);
      assert.equal(yield* Queue.take(responses), "Chunk");
      yield* server.write(0, { _tag: "Ack", requestId });
      assert.equal(yield* Queue.take(responses), "Exit");
    }).pipe(Effect.scoped),
  );

  it.effect("passes the command's own error on", () =>
    Effect.gen(function* () {
      const error = yield* Stream.make("committed").pipe(
        Stream.concat(Stream.fail("push rejected")),
        finishAfterDisconnect,
        Stream.runDrain,
        Effect.flip,
      );
      assert.equal(error, "push rejected");
    }),
  );
});

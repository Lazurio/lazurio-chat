import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { BuddySignalError, followBuddySignal } from "./buddySignalCli.ts";

const quiet = `{"version":1,"state":"quiet"}`;
const waiting = `{"version":1,"state":"waiting"}`;

it.effect("says that the sign is gone with the server, and goes on after its restart", () =>
  Effect.gen(function* () {
    const printed: Array<string> = [];
    const down = new BuddySignalError({ code: "server_not_running", message: "Not running." });
    const connections = [
      { lines: [quiet, waiting] },
      { failure: down },
      { failure: down },
      // The state from before the restart is printed again: a reader was told that it was unknown.
      { lines: [waiting] },
      { failure: new BuddySignalError({ code: "not_buddy", message: "No Buddy." }) },
    ];
    const followed = yield* followBuddySignal(
      (use) => {
        const next = connections.shift()!;
        return "failure" in next
          ? Effect.fail(next.failure!)
          : use(Stream.fromIterable(next.lines!));
      },
      (line) => Effect.sync(() => void printed.push(line)),
    ).pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust("1 minute");

    assert.equal((yield* Fiber.join(followed)).code, "not_buddy");
    const states = printed.map((line) => {
      const { state, reason } = JSON.parse(line) as { state: string; reason?: string };
      return reason ?? state;
    });
    assert.deepEqual(states, [
      "quiet",
      "waiting",
      "connection_lost",
      "server_not_running",
      "waiting",
      "connection_lost",
      "not_buddy",
    ]);
  }),
);

import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makePreparedSessions, type PrepareSessionInput } from "./PreparedSessions.ts";

const typing = (owner: string, thread: string, model = "a"): PrepareSessionInput => ({
  owner,
  appThread: { id: ThreadId.make(thread) } as OrchestrationV2AppThread,
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model },
  runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: "/folder" },
});

const setup = Effect.gen(function* () {
  const waiting = new Set<string>();
  const live = new Set<string>();
  const state = { starts: 0, fails: false };
  const sessions = makePreparedSessions({
    parentScope: yield* Effect.scope,
    isLive: ({ appThread }) => Effect.sync(() => live.has(appThread.id)),
    start: ({ appThread, modelSelection }) =>
      Effect.gen(function* () {
        state.starts++;
        if (state.fails) return yield* Effect.fail("no");
        const name = `${appThread.id}:${modelSelection.model}`;
        yield* Effect.acquireRelease(
          Effect.sync(() => waiting.add(name)),
          () => Effect.sync(() => waiting.delete(name)),
        );
      }),
  });
  const type = (...input: Parameters<typeof typing>) =>
    sessions.prepare(typing(...input)).pipe(Effect.andThen(Effect.yieldNow));
  return { live, sessions, state, type, waiting };
});

it.effect("keeps an agent for a minute after the last typing", () =>
  Effect.gen(function* () {
    const { state, type, waiting } = yield* setup;
    yield* type("ann", "one");
    yield* TestClock.adjust("50 seconds");
    yield* type("ann", "one");
    yield* TestClock.adjust("50 seconds");
    expect([state.starts, [...waiting]]).toEqual([1, ["one:a"]]);
    yield* TestClock.adjust("10 seconds");
    expect([...waiting]).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("keeps one per person and three in all", () =>
  Effect.gen(function* () {
    const { type, waiting } = yield* setup;
    yield* type("ann", "one");
    yield* type("ann", "one", "b");
    expect([...waiting]).toEqual(["one:b"]);
    yield* type("ann", "two");
    expect([...waiting]).toEqual(["two:a"]);
    yield* type("bob", "three");
    yield* type("cid", "four");
    yield* type("dee", "five");
    expect([...waiting]).toEqual(["two:a", "three:a", "four:a"]);
    // Two people in one thread share its place.
    yield* type("dee", "four");
    expect([...waiting]).toEqual(["two:a", "three:a", "four:a"]);
  }).pipe(Effect.scoped),
);

it.effect("starts none beside a live session, and lets go of one that a turn has taken", () =>
  Effect.gen(function* () {
    const { live, sessions, state, type, waiting } = yield* setup;
    live.add("one");
    yield* type("ann", "one");
    expect(state.starts).toBe(0);
    yield* type("ann", "two");
    expect(yield* sessions.threadOpens(ThreadId.make("other"))).toBe(false);
    expect(yield* sessions.threadOpens(ThreadId.make("two"))).toBe(true);
    yield* TestClock.adjust("15 seconds");
    expect([...waiting]).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("ends with a change of the settings or of the provider, and survives a failure", () =>
  Effect.gen(function* () {
    const { sessions, state, type, waiting } = yield* setup;
    yield* type("ann", "one");
    yield* sessions.dropAll;
    expect([...waiting]).toEqual([]);
    yield* type("ann", "one");
    yield* sessions.dropInstance(ProviderInstanceId.make("codex"));
    expect(waiting.size).toBe(1);
    yield* sessions.dropInstance(ProviderInstanceId.make("claudeAgent"));
    expect(waiting.size).toBe(0);
    state.fails = true;
    yield* type("ann", "one");
    yield* Effect.yieldNow;
    state.fails = false;
    yield* type("ann", "one");
    expect(waiting.size).toBe(1);
  }).pipe(Effect.scoped),
);

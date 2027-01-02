import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { expect, it } from "@effect/vitest";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import {
  ClaudeAgentSdkQueryRunnerError,
  type ClaudeAgentSdkQueryOpenInput,
  type ClaudeAgentSdkQuerySession,
} from "./ClaudeAdapterSupport.ts";
import { makeClaudePreparedQueries } from "./ClaudePreparedQueries.ts";

const threadId = ThreadId.make("thread");
const start = (
  options: Partial<ClaudeAgentSdkQueryOpenInput["options"]> = {},
  sessionId = "one",
): ClaudeAgentSdkQueryOpenInput => ({
  threadId,
  providerSessionId: ProviderSessionId.make(`session:${sessionId}`),
  options: {
    cwd: "/folder",
    model: "model-a",
    sessionId: "native",
    env: { TOKEN: "x" },
    title: "New thread",
    canUseTool: () => Promise.resolve({ behavior: "deny", message: sessionId }),
    ...options,
  } as ClaudeAgentSdkQueryOpenInput["options"],
});

/** Records what starts and ends. `gate` holds every start back; `fail` makes it fail. */
const setup = (
  options: {
    readonly gate?: Effect.Effect<void>;
    readonly fail?: boolean;
    readonly messages?: ReadonlyArray<SDKMessage>;
  } = {},
) => {
  const state = { files: "files" as string | undefined, log: [] as Array<string>, opened: 0 };
  const started: Array<ClaudeAgentSdkQueryOpenInput> = [];
  const exits: Array<Deferred.Deferred<void>> = [];
  const queries = makeClaudePreparedQueries({
    readStartupFiles: () => Effect.sync(() => state.files),
    record: (outcome) => Effect.sync(() => void state.log.push(outcome)),
    open: Effect.fnUntraced(function* (input) {
      const id = ++state.opened;
      started.push(input);
      yield* (options.gate ?? Effect.void).pipe(
        Effect.onInterrupt(() => Effect.sync(() => void state.log.push(`stopped ${id}`))),
      );
      if (options.fail) {
        return yield* new ClaudeAgentSdkQueryRunnerError({ method: "query", cause: "no" });
      }
      const exited = yield* Deferred.make<void>();
      exits.push(exited);
      return {
        messages: Stream.fromIterable(options.messages ?? []),
        abandon: Effect.sync(() => void state.log.push(`ended ${id}`)),
        close: Effect.sync(() => void state.log.push(`closed ${id}`)),
        exited: Deferred.await(exited),
      } as Partial<ClaudeAgentSdkQuerySession> as ClaudeAgentSdkQuerySession;
    }),
  });
  return { exits, queries, started, state };
};

it.effect("hands over the process that the start would make, and only once", () =>
  Effect.gen(function* () {
    const { queries, started, state } = setup();
    const scope = yield* Scope.make();
    expect(yield* queries.prepare(start()).pipe(Scope.provide(scope))).toBe(true);
    expect(queries.sessionId(threadId)).toBe("native");
    const session = yield* queries.open(start({ title: "Fix the login" }, "two"));
    expect(state.opened).toBe(1);
    // The adapter renames it from this title to the thread's.
    expect(session.openedTitle).toBe("New thread");
    // From here on the process asks the session that took it.
    expect(
      yield* Effect.promise(() => started[0]!.options.canUseTool!("Bash", {}, {} as never)),
    ).toEqual({ behavior: "deny", message: "two" });
    yield* Scope.close(scope, Exit.void);
    expect(state.log).toEqual(["used"]);
    expect(queries.sessionId(threadId)).toBeUndefined();
  }),
);

it.effect("starts anew for anything else, and ends the process that waited", () =>
  Effect.gen(function* () {
    for (const change of [
      { options: { model: "model-b" } },
      { options: { env: { TOKEN: "y" } } },
      { options: { cwd: "/other" } },
      { options: { permissionMode: "plan" as const } },
      { options: { resume: "native", sessionId: undefined } },
      { options: {}, files: "other files" },
      { options: {}, files: undefined },
    ]) {
      const { queries, started, state } = setup();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* queries.prepare(start());
          if ("files" in change) state.files = change.files;
          const session = yield* queries.open(start(change.options as never));
          yield* Effect.yieldNow;
          expect(session.openedTitle).toBeUndefined();
        }),
      );
      expect(started).toHaveLength(2);
      expect(state.log).toEqual(["ended 1", "changed"]);
    }
  }),
);

it.effect("leaves the process to its thread when a helper starts beside it", () =>
  Effect.gen(function* () {
    const { queries, state } = setup();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* queries.prepare(start());
        yield* queries.open({ ...start({ sessionId: "copy" }), untracked: true });
        yield* queries.open(start());
      }),
    );
    expect([state.opened, state.log]).toEqual([2, ["used"]]);
  }),
);

it.effect("lets a message take a process that is still starting", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    const { queries, state } = setup({ gate: Deferred.await(gate) });
    const scope = yield* Scope.make();
    yield* queries.prepare(start()).pipe(Scope.provide(scope), Effect.forkChild);
    yield* Effect.yieldNow;
    const sent = yield* queries.open(start()).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* Scope.close(scope, Exit.void);
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.join(sent);
    expect([state.opened, state.log]).toEqual([1, ["used"]]);
  }),
);

it.effect("ends a process that no message came for, also while it starts", () =>
  Effect.gen(function* () {
    const ready = setup();
    yield* Effect.scoped(ready.queries.prepare(start()));
    expect(ready.state.log).toEqual(["ended 1", "unused"]);

    const starting = setup({ gate: Effect.never });
    const scope = yield* Scope.make();
    yield* starting.queries.prepare(start()).pipe(Scope.provide(scope), Effect.forkChild);
    yield* Effect.yieldNow;
    yield* Scope.close(scope, Exit.void);
    expect(starting.state.log).toEqual(["stopped 1", "unused"]);
  }),
);

it.effect("starts anew when the process failed or died meanwhile", () =>
  Effect.gen(function* () {
    const failing = setup({ fail: true });
    yield* Effect.scoped(
      Effect.gen(function* () {
        expect(yield* failing.queries.prepare(start())).toBe(false);
        expect(Exit.isFailure(yield* Effect.exit(failing.queries.open(start())))).toBe(true);
      }),
    );
    expect(failing.state.opened).toBe(2);

    const dying = setup();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* dying.queries.prepare(start());
        yield* Deferred.succeed(dying.exits[0]!, undefined);
        yield* Effect.yieldNow;
        yield* dying.queries.open(start());
      }),
    );
    expect(dying.state.opened).toBe(2);
  }),
);

it.effect("starts nothing beside a process that has a message, nor where a hook could act", () =>
  Effect.gen(function* () {
    const { exits, queries, state } = setup();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* queries.open(start());
        expect(yield* queries.prepare(start())).toBe(false);
        yield* Deferred.succeed(exits[0]!, undefined);
        yield* Effect.yieldNow;
        state.files = undefined;
        expect(yield* queries.prepare(start())).toBe(false);
        state.files = "files";
        expect(yield* queries.prepare(start())).toBe(true);
      }),
    );

    // Set in a place that nobody looked at, the hook shows when an ordinary session runs it.
    const hooked = setup({
      messages: [
        { type: "system", subtype: "hook_started", hook_event: "SessionStart" } as SDKMessage,
      ],
    });
    const session = yield* hooked.queries.open(start());
    yield* Stream.runDrain(session.messages);
    yield* Deferred.succeed(hooked.exits[0]!, undefined);
    yield* Effect.yieldNow;
    expect(yield* Effect.scoped(hooked.queries.prepare(start()))).toBe(false);
  }),
);

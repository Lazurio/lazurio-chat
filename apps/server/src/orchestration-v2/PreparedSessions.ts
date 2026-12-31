import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** How long an agent waits for a message after its person last typed. */
const UNUSED_TIMEOUT = "60 seconds";
/** From opening its session to starting its turn, a thread takes the agent well within this. */
const TAKEN_TIMEOUT = "15 seconds";
const MAX_PER_SERVER = 3;

export interface PrepareSessionInput {
  /** The client session of the person who types. Each keeps one agent ready at the most. */
  readonly owner: string;
  readonly appThread: OrchestrationV2AppThread;
  readonly modelSelection: ModelSelection;
  readonly runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy;
  readonly providerThread?: OrchestrationV2ProviderThread;
}

interface PreparedEntry {
  readonly owner: string;
  readonly instanceId: ProviderInstanceId;
  /** What the person had chosen, to notice that they chose something else. */
  readonly request: string;
  readonly scope: Scope.Closeable;
  timer: Fiber.Fiber<void> | undefined;
}

/**
 * The agents that started while a message was still being typed, with their number and their time.
 * They belong to no thread yet: nothing is stored or shown, and a message that never comes leaves
 * nothing behind.
 */
export function makePreparedSessions<E>(dependencies: {
  readonly parentScope: Scope.Scope;
  readonly isLive: (input: PrepareSessionInput) => Effect.Effect<boolean>;
  /** Opens a session that nobody else sees and runs `prepareTurn` on it. */
  readonly start: (input: PrepareSessionInput) => Effect.Effect<void, E, Scope.Scope>;
}) {
  const entries = new Map<ThreadId, PreparedEntry>();

  const drop = (threadId: ThreadId, entry: PreparedEntry) =>
    Effect.suspend(() => {
      if (entries.get(threadId) !== entry) return Effect.void;
      entries.delete(threadId);
      return Scope.close(entry.scope, Exit.void);
    });
  const dropWhere = Effect.fnUntraced(function* (
    matches: (entry: PreparedEntry, threadId: ThreadId) => boolean,
  ) {
    yield* Effect.forEach(
      [...entries].filter(([threadId, entry]) => matches(entry, threadId)),
      ([threadId, entry]) => drop(threadId, entry),
      { concurrency: "unbounded", discard: true },
    );
  });

  const keepFor = Effect.fnUntraced(function* (
    threadId: ThreadId,
    entry: PreparedEntry,
    timeout: typeof UNUSED_TIMEOUT | typeof TAKEN_TIMEOUT,
  ) {
    const previous = entry.timer;
    entry.timer = yield* Effect.sleep(timeout).pipe(
      Effect.andThen(drop(threadId, entry)),
      Effect.forkIn(dependencies.parentScope),
    );
    if (previous !== undefined) yield* Fiber.interrupt(previous);
  });

  const prepare = Effect.fn("PreparedSessions.prepare")(function* (input: PrepareSessionInput) {
    const threadId = input.appThread.id;
    const request = encodeJson([
      input.modelSelection,
      input.runtimePolicy.runtimeMode,
      input.runtimePolicy.interactionMode,
      input.runtimePolicy.cwd,
    ]);
    const current = entries.get(threadId);
    if (yield* dependencies.isLive(input)) {
      if (current !== undefined) yield* drop(threadId, current);
      return;
    }
    if (current?.owner === input.owner && current.request === request) {
      return yield* keepFor(threadId, current, UNUSED_TIMEOUT);
    }
    // They moved to another thread, or chose another model.
    yield* dropWhere((entry, id) => entry.owner === input.owner || id === threadId);
    if (entries.size >= MAX_PER_SERVER) return;
    const entry: PreparedEntry = {
      owner: input.owner,
      instanceId: input.modelSelection.instanceId,
      request,
      scope: yield* Scope.fork(dependencies.parentScope),
      timer: undefined,
    };
    if (entries.size >= MAX_PER_SERVER || entries.has(threadId)) {
      return yield* Scope.close(entry.scope, Exit.void);
    }
    entries.set(threadId, entry);
    yield* keepFor(threadId, entry, UNUSED_TIMEOUT);
    yield* dependencies.start(input).pipe(
      Scope.provide(entry.scope),
      Effect.catchCause((cause) =>
        // The scope to close holds this fiber.
        drop(threadId, entry).pipe(
          Effect.forkIn(dependencies.parentScope),
          Effect.andThen(
            Effect.logDebug("orchestration-v2.start-while-typing-failed", { threadId, cause }),
          ),
        ),
      ),
      Effect.forkIn(entry.scope),
    );
  });

  /** Called when a thread opens its own session. Succeeds with whether an agent waits for it. */
  const threadOpens = Effect.fnUntraced(function* (threadId: ThreadId) {
    const entry = entries.get(threadId);
    if (entry !== undefined) yield* keepFor(threadId, entry, TAKEN_TIMEOUT);
    return entry !== undefined;
  });

  return {
    prepare,
    threadOpens,
    dropAll: dropWhere(() => true),
    dropInstance: (instanceId: ProviderInstanceId) =>
      dropWhere((entry) => entry.instanceId === instanceId),
  };
}
export type PreparedSessions = ReturnType<typeof makePreparedSessions>;

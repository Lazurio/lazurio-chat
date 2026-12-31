import * as NodeUtil from "node:util";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type {
  ClaudeAgentSdkQueryOpenInput,
  ClaudeAgentSdkQueryRunnerError,
  ClaudeAgentSdkQuerySession,
} from "./ClaudeAdapterSupport.ts";

type AnyFunction = (...args: ReadonlyArray<unknown>) => unknown;

/** Copies plain data and passes every function in it, in a fixed order, through `replace`. */
function mapFunctions(value: unknown, replace: (value: AnyFunction) => unknown): unknown {
  if (typeof value === "function") return replace(value as AnyFunction);
  if (Array.isArray(value)) return value.map((entry) => mapFunctions(entry, replace));
  if (value === null || typeof value !== "object") return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, mapFunctions(entry, replace)]),
  );
}

/**
 * Everything that decides what the process is, as data. The title is left out because the adapter
 * renames a process it takes over, and the other two only say who asked.
 */
function identityOf(input: ClaudeAgentSdkQueryOpenInput) {
  const { onStartupPhase: _phase, providerSessionId: _session, options, ...rest } = input;
  const { title: _title, ...process } = options;
  return mapFunctions(
    {
      ...rest,
      process,
      retried: Object.keys(options.mcpServers ?? {}).filter((name) =>
        input.retryMcpInBackground?.(name),
      ),
    },
    () => "function",
  );
}

function functionsOf(input: ClaudeAgentSdkQueryOpenInput): ReadonlyArray<AnyFunction> {
  const found: Array<AnyFunction> = [];
  mapFunctions(input.options, (value) => found.push(value));
  return found;
}

interface PreparedQuery {
  readonly identity: unknown;
  readonly files: string;
  readonly title: string | undefined;
  readonly sessionId: string | undefined;
  /** Undefined when the process did not start. */
  readonly session: Deferred.Deferred<ClaudeAgentSdkQuerySession | undefined>;
  /** The process calls these. They belong to whoever has the process. */
  callbacks: ReadonlyArray<AnyFunction>;
  exited: boolean;
  opening: Fiber.Fiber<unknown, unknown> | undefined;
}

export type ClaudePreparedQueryOutcome = "used" | "unused" | "changed" | "failed";

/**
 * Claude Code processes that started before their message. One belongs to a thread until the
 * thread's next `take`, which hands it over only for exactly the start it was made for.
 */
export function makeClaudePreparedQueries(dependencies: {
  readonly open: (
    input: ClaudeAgentSdkQueryOpenInput,
  ) => Effect.Effect<ClaudeAgentSdkQuerySession, ClaudeAgentSdkQueryRunnerError>;
  readonly readStartupFiles: (
    options: ClaudeAgentSdkQueryOpenInput["options"],
  ) => Effect.Effect<string | undefined>;
  readonly record?: (outcome: ClaudePreparedQueryOutcome) => Effect.Effect<void>;
}) {
  const prepared = new Map<ThreadId, PreparedQuery>();
  /** Threads with a process that got a message or is about to. A second one would only wait. */
  const running = new Map<ThreadId, ClaudeAgentSdkQueryOpenInput>();
  // Folders where a session has run a hook before its first message, wherever that hook is set.
  const hookedFolders = new Set<string>();
  const record = dependencies.record ?? (() => Effect.void);
  const end = (session: ClaudeAgentSdkQuerySession) =>
    (session.abandon ?? session.close).pipe(Effect.ignore);

  const noticeHooks = (
    input: ClaudeAgentSdkQueryOpenInput,
    session: ClaudeAgentSdkQuerySession,
  ): ClaudeAgentSdkQuerySession => ({
    ...session,
    messages: session.messages.pipe(
      Stream.tap((message) =>
        Effect.sync(() => {
          if (
            message.type === "system" &&
            message.subtype === "hook_started" &&
            (message.hook_event === "SessionStart" || message.hook_event === "Setup")
          ) {
            hookedFolders.add(input.options.cwd ?? "");
          }
        }),
      ),
    ),
  });

  const discard = (query: PreparedQuery, outcome: ClaudePreparedQueryOutcome) =>
    (query.opening === undefined ? Effect.void : Fiber.interrupt(query.opening)).pipe(
      Effect.andThen(Deferred.await(query.session)),
      Effect.flatMap((session) => (session === undefined ? Effect.void : end(session))),
      Effect.andThen(record(outcome)),
    );

  const prepare = Effect.fn("ClaudePreparedQueries.prepare")(function* (
    input: ClaudeAgentSdkQueryOpenInput,
  ): Effect.fn.Return<boolean, never, Scope.Scope> {
    const { threadId } = input;
    const isTaken = () => prepared.has(threadId) || running.has(threadId);
    if (isTaken() || hookedFolders.has(input.options.cwd ?? "")) return false;
    // Read first, so that a change during the start counts as one.
    const files = yield* dependencies.readStartupFiles(input.options);
    if (files === undefined || isTaken()) return false;
    const query: PreparedQuery = {
      identity: identityOf(input),
      files,
      title: input.options.title,
      sessionId: input.options.sessionId,
      session: yield* Deferred.make<ClaudeAgentSdkQuerySession | undefined>(),
      callbacks: functionsOf(input),
      exited: false,
      opening: undefined,
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => prepared.set(threadId, query)),
      () =>
        Effect.suspend(() => {
          if (prepared.get(threadId) !== query) return Effect.void;
          prepared.delete(threadId);
          return discard(query, "unused");
        }),
    );
    let index = 0;
    const options = mapFunctions(input.options, () => {
      const own = index++;
      return (...args: ReadonlyArray<unknown>) => query.callbacks[own]!(...args);
    }) as ClaudeAgentSdkQueryOpenInput["options"];
    // On its own, because a message can take the process while it still starts, and the scope
    // that asked for it then ends.
    query.opening = yield* dependencies.open({ ...input, options }).pipe(
      Effect.option,
      Effect.map(Option.getOrUndefined),
      // Claude Code did not get along with a server, so the ordinary start decides what to do.
      Effect.filterOrElse(
        (session) => session?.unavailableMcpServers === undefined,
        (session) =>
          session === undefined ? Effect.undefined : end(session).pipe(Effect.as(undefined)),
      ),
      Effect.flatMap((session) => Deferred.succeed(query.session, session)),
      Effect.onError(() => Deferred.succeed(query.session, undefined)),
      Effect.forkDetach({ startImmediately: true }),
    );
    const session = yield* Deferred.await(query.session);
    if (session?.exited !== undefined) {
      yield* session.exited.pipe(
        Effect.andThen(
          Effect.sync(() => {
            query.exited = true;
          }),
        ),
        Effect.forkScoped,
      );
    }
    return session !== undefined;
  });

  /** The thread's process, if it is the one that `input` would start. It ends otherwise. */
  const take = Effect.fn("ClaudePreparedQueries.take")(function* (
    input: ClaudeAgentSdkQueryOpenInput,
  ) {
    const query = prepared.get(input.threadId);
    if (query === undefined) return undefined;
    prepared.delete(input.threadId);
    const drop = (outcome: ClaudePreparedQueryOutcome) =>
      Effect.annotateCurrentSpan({ "claude.prepared": outcome }).pipe(
        Effect.andThen(discard(query, outcome).pipe(Effect.forkDetach({ startImmediately: true }))),
        Effect.as(undefined),
      );
    return yield* Effect.gen(function* () {
      if (input.resume || !NodeUtil.isDeepStrictEqual(query.identity, identityOf(input))) {
        return yield* drop("changed");
      }
      const [files, session] = yield* Effect.all(
        [dependencies.readStartupFiles(input.options), Deferred.await(query.session)],
        { concurrency: "unbounded" },
      );
      if (session === undefined) return yield* drop("failed");
      if (files !== query.files || query.exited) return yield* drop("changed");
      query.callbacks = functionsOf(input);
      yield* record("used");
      yield* Effect.annotateCurrentSpan({ "claude.prepared": "used" });
      return {
        ...session,
        ...(query.title === undefined ? {} : { openedTitle: query.title }),
      } satisfies ClaudeAgentSdkQuerySession;
    }).pipe(Effect.onInterrupt(() => drop("unused")));
  });

  return {
    prepare,
    /** The session id that the thread's process already has, for a thread that has none yet. */
    sessionId: (threadId: ThreadId) => prepared.get(threadId)?.sessionId,
    open: Effect.fnUntraced(function* (input: ClaudeAgentSdkQueryOpenInput) {
      const { threadId } = input;
      // A helper beside the thread's agent, such as one that compacts a copy.
      if (input.untracked) return yield* dependencies.open(input);
      const stopRunning = Effect.sync(() => {
        if (running.get(threadId) === input) running.delete(threadId);
      });
      running.set(threadId, input);
      const session = yield* take(input).pipe(
        Effect.filterOrElse(Predicate.isNotUndefined, () => dependencies.open(input)),
        Effect.onError(() => stopRunning),
      );
      yield* (session.exited ?? Effect.void).pipe(
        Effect.andThen(stopRunning),
        Effect.forkDetach({ startImmediately: true }),
      );
      return noticeHooks(input, session);
    }),
  };
}

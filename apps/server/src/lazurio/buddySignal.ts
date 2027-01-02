import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { authenticateRawRouteWithScope } from "../http.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import type { ProjectionRecords } from "../orchestration-v2/ProjectionStore.ts";
import { BuddyTaskFailures } from "./buddyTaskFailures.ts";
import { ControlPlane } from "./controlPlane.ts";
import { folders, isBuddyMain } from "./folder.ts";

/** The one source of the sign by Buddy's figure, one JSON line for each change. */
export const BUDDY_SIGNAL_ROUTE = "/api/lazurio/buddy/signal";
/** Blank lines between changes, so a reader notices a connection that is gone. */
export const SIGNAL_HEARTBEAT = Duration.seconds(25);
/** Scheduled tasks and the Control Plane change no thread, so they are read on this beat. */
const REREAD = Duration.seconds(30);
/** A turn commits many events; the sign needs only the state after them. */
const SETTLE = Duration.millis(300);

export const BuddySignalState = Schema.Literals(["waiting", "failed", "answered", "quiet"]);
export type BuddySignalState = typeof BuddySignalState.Type;
export const BuddySignalStarter = Schema.Literals(["person", "other"]);
export type BuddySignalStarter = typeof BuddySignalStarter.Type;

export const BuddySignal = Schema.Struct({
  version: Schema.Literal(1),
  state: BuddySignalState,
  threadId: Schema.String,
  since: Schema.NullOr(Schema.String),
  request: Schema.NullOr(Schema.Struct({ kind: Schema.String })),
  startedBy: Schema.NullOr(BuddySignalStarter),
});
export type BuddySignal = typeof BuddySignal.Type;

type SignalRun = Pick<
  OrchestrationV2Run,
  "id" | "ordinal" | "status" | "userMessageId" | "completedAt"
>;
type SignalRequest = Pick<OrchestrationV2RuntimeRequest, "kind" | "createdAt"> & {
  /** The run whose turn asked, where its node names one. */
  readonly runId: RunId | null;
};
export type BuddySignalStarterMessage = Pick<
  OrchestrationV2ConversationMessage,
  "createdBy" | "senderThreadId" | "scheduledTaskId"
>;

export interface BuddySignalInput {
  readonly threadId: ThreadId;
  readonly lastVisitedAt: DateTime.Utc | null;
  readonly runs: ReadonlyArray<SignalRun>;
  readonly pendingRequests: ReadonlyArray<SignalRequest>;
  /** Runs someone asked to stop (a `run_interrupt_request` item); any other interrupt is a fault. */
  readonly stopRequested: ReadonlySet<RunId>;
  /** The last failed run of each scheduled task bound to the thread. */
  readonly failedTaskRuns: ReadonlyArray<DateTime.Utc>;
  /**
   * When the Control Plane form now published was, if it holds an item the person is to answer
   * (`controlPlaneWaiting`); null otherwise. Optional for readers that have no Control Plane.
   */
  readonly controlPlaneWaitingSince?: DateTime.Utc | null;
  readonly messages: ReadonlyMap<MessageId, BuddySignalStarterMessage>;
}

const millis = (value: DateTime.Utc) => DateTime.toEpochMillis(value);

/** The kinds of a Control Plane item the person answers; info, reversible, message and metric only say. */
const ANSWERED_KINDS: ReadonlySet<unknown> = new Set([
  "decision",
  "choice",
  "text",
  "irreversible",
]);

/**
 * Whether a published Control Plane form holds an item the person is to answer: one of the kinds
 * they answer that is not `done`, as the form in Buddy's window shows it waiting.
 */
export function controlPlaneWaiting(form: unknown): boolean {
  if (typeof form !== "object" || form === null) return false;
  const sections = (form as { readonly sections?: unknown }).sections;
  if (!Array.isArray(sections)) return false;
  return sections.some((section) => {
    const items = (section as { readonly items?: unknown } | null)?.items;
    return (
      Array.isArray(items) &&
      items.some(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          ANSWERED_KINDS.has((item as { readonly kind?: unknown }).kind) &&
          (item as { readonly state?: unknown }).state !== "done",
      )
    );
  });
}
const SETTLED = new Set<OrchestrationV2Run["status"]>(["completed", "failed", "interrupted"]);

/** The last run that settled the thread's line; a stopped or cancelled one is no fault. */
const lastSettledRun = (runs: ReadonlyArray<SignalRun>) =>
  runs
    .filter((run) => SETTLED.has(run.status) && run.completedAt !== null)
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .at(-1);

const isFault = (run: SignalRun, stopRequested: ReadonlySet<RunId>) =>
  run.status === "failed" || (run.status === "interrupted" && !stopRequested.has(run.id));

const unreadCompletedRuns = (input: Pick<BuddySignalInput, "runs" | "lastVisitedAt">) =>
  input.runs.filter(
    (run) =>
      run.status === "completed" &&
      run.completedAt !== null &&
      (input.lastVisitedAt === null || millis(run.completedAt) > millis(input.lastVisitedAt)),
  );

/** The user messages whose senders the signal needs, so a reader loads only those. */
export function buddySignalMessageIds(
  input: Omit<BuddySignalInput, "messages" | "threadId">,
): Array<MessageId> {
  const byId = new Map(input.runs.map((run) => [run.id, run]));
  const runs = [
    ...input.pendingRequests.flatMap((request) =>
      request.runId === null ? [] : [byId.get(request.runId)],
    ),
    lastSettledRun(input.runs),
    ...unreadCompletedRuns(input),
  ];
  return [...new Set(runs.flatMap((run) => (run === undefined ? [] : [run.userMessageId])))];
}

function starterOf(
  run: SignalRun | undefined,
  messages: BuddySignalInput["messages"],
): BuddySignalStarter | null {
  if (run === undefined) return null;
  const message = messages.get(run.userMessageId);
  if (message === undefined) return null;
  return message.createdBy === "user" &&
    message.senderThreadId === undefined &&
    message.scheduledTaskId === undefined
    ? "person"
    : "other";
}

/**
 * Waiting on a pending request, else failed (the last settled turn failed or was interrupted
 * without a stop request, or a bound task failed after it), else answered (completed after
 * `lastVisitedAt`), else quiet. `since` is the oldest cause; `startedBy` is the person's if any.
 */
export function buddySignalOf(input: BuddySignalInput): BuddySignal {
  const base = { version: 1 as const, threadId: input.threadId };
  const byId = new Map(input.runs.map((run) => [run.id, run]));
  const iso = (value: DateTime.Utc) => DateTime.formatIso(value);

  const pending = input.pendingRequests.toSorted(
    (left, right) => millis(left.createdAt) - millis(right.createdAt),
  )[0];
  if (pending !== undefined)
    return {
      ...base,
      state: "waiting",
      since: iso(pending.createdAt),
      request: { kind: pending.kind },
      startedBy: starterOf(
        pending.runId === null ? undefined : byId.get(pending.runId),
        input.messages,
      ),
    };

  // A Control Plane item waiting for the person lights the same sign as a question: Buddy asks
  // there instead of through the question tool, which would stop his scheduled tasks. A runtime
  // request goes first; the item says `user_input`, so a reader shows it as a question. It goes
  // out when Buddy publishes the form again with the item done or gone, not when the answer is sent.
  if (input.controlPlaneWaitingSince != null)
    return {
      ...base,
      state: "waiting",
      since: iso(input.controlPlaneWaitingSince),
      request: { kind: "user_input" },
      startedBy: null,
    };

  const settled = lastSettledRun(input.runs);
  // The latest completed turn clears a task's failure, also when a later turn was stopped.
  const lastCompleted = Math.max(
    Number.NEGATIVE_INFINITY,
    ...input.runs.flatMap((run) =>
      run.status === "completed" && run.completedAt !== null ? [millis(run.completedAt)] : [],
    ),
  );
  const taskFailure = input.failedTaskRuns
    .filter((at) => millis(at) > lastCompleted)
    .toSorted((left, right) => millis(left) - millis(right))[0];
  if (settled !== undefined && isFault(settled, input.stopRequested))
    return {
      ...base,
      state: "failed",
      since: iso(settled.completedAt as DateTime.Utc),
      request: null,
      startedBy: starterOf(settled, input.messages),
    };
  if (taskFailure !== undefined)
    return { ...base, state: "failed", since: iso(taskFailure), request: null, startedBy: "other" };

  const unread = unreadCompletedRuns(input).toSorted(
    (left, right) => millis(left.completedAt!) - millis(right.completedAt!),
  );
  const first = unread[0];
  if (first !== undefined)
    return {
      ...base,
      state: "answered",
      since: iso(first.completedAt!),
      request: null,
      startedBy: unread.some((run) => starterOf(run, input.messages) === "person")
        ? "person"
        : "other",
    };

  return { ...base, state: "quiet", since: null, request: null, startedBy: null };
}

/** Buddy's sign now, or null when it could not be read, which is never the same as quiet. */
export const readBuddySignal = Effect.fn("LazurioBuddySignal.read")(function* (threadId: ThreadId) {
  const orchestrator = yield* OrchestratorV2;
  const records = yield* orchestrator
    .getThreadRecords(threadId, ["runs", "runtimeRequests"], {
      runtimeRequestStatuses: ["pending"],
    })
    .pipe(Effect.option);
  if (Option.isNone(records)) return null;
  const { thread, runs, runtimeRequests } = records.value;
  const pending = runtimeRequests.filter((request) => request.status === "pending");
  let nodes: ProjectionRecords<"nodes">["nodes"] = [];
  if (pending.length > 0) {
    const read = yield* orchestrator
      .getThreadRecords(threadId, ["nodes"], {
        nodeIds: pending.map((request) => request.nodeId),
      })
      .pipe(Effect.option);
    if (Option.isNone(read)) return null;
    nodes = read.value.nodes;
  }
  const runOfNode = new Map(nodes.map((node) => [node.id, node.runId]));
  const interrupted = runs.filter((run) => run.status === "interrupted").map((run) => run.id);
  let turnItems: ProjectionRecords<"turnItems">["turnItems"] = [];
  if (interrupted.length > 0) {
    const read = yield* orchestrator
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["run_interrupt_request"],
        turnItemRunIds: interrupted,
      })
      .pipe(Effect.option);
    if (Option.isNone(read)) return null;
    turnItems = read.value.turnItems;
  }
  const failedTaskRuns = yield* (yield* BuddyTaskFailures).failedAt(threadId);
  const published = yield* (yield* ControlPlane).read(threadId);
  const publishedAt =
    published?.form !== undefined && controlPlaneWaiting(published.form)
      ? DateTime.make(published.publishedAt)
      : Option.none();
  const input = {
    lastVisitedAt: thread.lastVisitedAt,
    runs,
    pendingRequests: pending.map((request) => ({
      kind: request.kind,
      createdAt: request.createdAt,
      runId: runOfNode.get(request.nodeId) ?? null,
    })),
    stopRequested: new Set(turnItems.flatMap((item) => (item.runId === null ? [] : [item.runId]))),
    failedTaskRuns,
    controlPlaneWaitingSince: Option.getOrNull(publishedAt),
  };
  const messageIds = buddySignalMessageIds(input);
  let messages: BuddySignalInput["messages"] = new Map();
  if (messageIds.length > 0) {
    const read = yield* orchestrator.getMessagesById(threadId, messageIds).pipe(Effect.option);
    if (Option.isNone(read)) return null;
    messages = read.value;
  }
  return buddySignalOf({ ...input, threadId, messages });
});

const encodeLine = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Union([
      BuddySignal,
      Schema.Struct({
        version: Schema.Literal(1),
        state: Schema.Literal("unavailable"),
        reason: Schema.String,
      }),
    ]),
  ),
);

/** The sign as JSON lines: the one now, then one whenever it changes. */
export const buddySignalLines = Effect.fn("LazurioBuddySignal.lines")(function* (
  threadId: ThreadId,
) {
  const services = yield* Effect.context<OrchestratorV2 | BuddyTaskFailures | ControlPlane>();
  const orchestrator = yield* OrchestratorV2;
  const changes = orchestrator.streamDomainEvents.pipe(
    Stream.filter((event) => event.threadId === threadId),
    Stream.debounce(SETTLE),
  );
  return Stream.merge(changes, Stream.tick(REREAD), { haltStrategy: "left" }).pipe(
    Stream.mapEffect(() => readBuddySignal(threadId).pipe(Effect.provideContext(services))),
    Stream.map((signal) =>
      encodeLine(signal ?? { version: 1, state: "unavailable", reason: "unavailable" }),
    ),
    Stream.changes,
  );
});

export const layer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const services = yield* Effect.context<OrchestratorV2 | BuddyTaskFailures | ControlPlane>();
    yield* router.add(
      "GET",
      BUDDY_SIGNAL_ROUTE,
      Effect.gen(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const threadId = isBuddyMain(folders) ? folders?.mainChat?.threadId : undefined;
        if (threadId === undefined)
          return HttpServerResponse.jsonUnsafe({ error: "not-buddy" }, { status: 404 });
        const lines = yield* buddySignalLines(threadId).pipe(Effect.provideContext(services));
        const heartbeat = Stream.tick(SIGNAL_HEARTBEAT).pipe(
          Stream.drop(1),
          Stream.map(() => ""),
        );
        return HttpServerResponse.stream(
          Stream.merge(lines, heartbeat, { haltStrategy: "left" }).pipe(
            Stream.map((line) => `${line}\n`),
            Stream.encodeText,
          ),
          {
            contentType: "application/x-ndjson",
            headers: { "cache-control": "no-store", "x-accel-buffering": "no" },
          },
        );
      }),
    );
  }),
);

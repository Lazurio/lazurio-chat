import * as NodeWorkerThreads from "node:worker_threads";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { rawAsset } from "../rawAsset.ts";

const SLOT_BYTES = 1024;
const MAX_CHANNELS = 8;
// Kernel function names, such as `S:futex_wait_queue`; `0` when the kernel does not tell.
const CHANNEL = /^(?:cpu|unknown:?\w{0,64}|[A-Za-z]:\w{0,64})$/;

const Milliseconds = Schema.optional(Schema.Finite);
const decodeReport = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      waitedMs: Schema.Record(Schema.String, Schema.Finite),
      mainCpuMs: Milliseconds,
      cpuQueueMs: Milliseconds,
      memoryStallMs: Milliseconds,
      ioStallMs: Milliseconds,
      hostCompactions: Schema.optional(Schema.Finite),
    }),
  ),
);

/** What the main thread did while its timer was late. Numbers and kernel function names only. */
export interface MainThreadWaitReport {
  /** Time per kernel wait channel; `cpu` is running or waiting for a CPU. */
  readonly waitedMs: Readonly<Record<string, number>>;
  /** The main thread's own CPU time, and its time queued for a CPU. */
  readonly mainCpuMs?: number;
  readonly cpuQueueMs?: number;
  /** Pressure stall time of the server's cgroup. */
  readonly memoryStallMs?: number;
  readonly ioStallMs?: number;
  /** Direct memory compactions on the whole host. */
  readonly hostCompactions?: number;
}

export const decodeMainThreadWait = (text: string): MainThreadWaitReport | undefined => {
  const report = Option.getOrUndefined(decodeReport(text));
  if (report === undefined) return undefined;
  const { waitedMs, ...counters } = report;
  const rounded = (values: Readonly<Record<string, number | undefined>>) =>
    Object.fromEntries(
      Object.entries(values).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, Math.max(0, Math.round(value))]],
      ),
    );
  return {
    waitedMs: rounded(
      Object.fromEntries(
        Object.entries(waitedMs)
          .filter(([channel]) => CHANNEL.test(channel))
          .slice(0, MAX_CHANNELS),
      ),
    ),
    ...rounded(counters),
  };
};

export interface MainThreadWaitOptions {
  /** How long the timer may be silent before the worker looks. */
  readonly lateMs: number;
  readonly lookMs?: number;
  readonly lateLookMs?: number;
  readonly startWorker?: (
    source: string,
    options: NodeWorkerThreads.WorkerOptions,
  ) => NodeWorkerThreads.Worker;
}

export interface MainThreadWait {
  /** Starts the worker once. Until then nothing runs and `take` returns nothing. */
  readonly start: () => void;
  /** Call from the main thread's timer. */
  readonly beat: () => void;
  /** The report since the last call, if the timer was late. */
  readonly take: () => MainThreadWaitReport | undefined;
}

/**
 * A worker that watches the main thread's timer. It only ever reads /proc, does not keep the
 * process alive, and any failure leaves the stall log as it is without it.
 */
export const make = Effect.fn("MainThreadWait.make")(function* (
  options: MainThreadWaitOptions,
): Effect.fn.Return<MainThreadWait, never, Scope.Scope> {
  const supported = (yield* HostProcess.Platform) === "linux";
  const beat = new Int32Array(new SharedArrayBuffer(4));
  const published = new Int32Array(new SharedArrayBuffer(4));
  const slots = new Uint8Array(new SharedArrayBuffer(2 * SLOT_BYTES));
  const startWorker =
    options.startWorker ??
    ((source, workerOptions) => new NodeWorkerThreads.Worker(source, workerOptions));
  const decoder = new TextDecoder();
  let attempted = !supported;
  let worker: NodeWorkerThreads.Worker | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      attempted = true;
      void worker?.terminate().catch(() => {});
    }),
  );
  return {
    start: () => {
      if (attempted) return;
      attempted = true;
      try {
        worker = startWorker(rawAsset("observability/mainThreadWait.raw.cjs"), {
          eval: true,
          name: "main-thread-wait",
          env: {},
          execArgv: [],
          workerData: {
            beat,
            published,
            slots,
            lateMs: options.lateMs,
            lookMs: options.lookMs ?? 500,
            lateLookMs: options.lateLookMs ?? 100,
          },
          // Room to spare: it holds a few numbers, and running out must never be a question.
          resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 2 },
        });
        worker.on("error", () => {});
        worker.unref();
      } catch {
        // No thread to spare: the stall log goes on without this part.
      }
    },
    beat: () => {
      Atomics.add(beat, 0, 1);
    },
    take: () => {
      const slot = Atomics.exchange(published, 0, 0);
      if (slot === 0) return undefined;
      // Copied: TextDecoder does not read shared memory.
      return decodeMainThreadWait(
        decoder.decode(slots.slice((slot - 1) * SLOT_BYTES, slot * SLOT_BYTES)),
      );
    },
  };
});

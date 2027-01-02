import * as NodeWorkerThreads from "node:worker_threads";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { rawAsset } from "../rawAsset.ts";
import * as MainThreadWait from "./MainThreadWait.ts";

interface Shared {
  readonly published: Int32Array;
  readonly slots: Uint8Array;
}

// The real worker on this process's main thread. Tests hold the thread until the worker has
// published, so no test depends on how fast the machine is.
const watched = Effect.fnUntraced(function* (lateMs: number) {
  let shared: Shared | undefined;
  let worker: NodeWorkerThreads.Worker | undefined;
  const wait = yield* MainThreadWait.make({
    lateMs,
    lookMs: 5,
    lateLookMs: 5,
    startWorker: (source, options) => {
      shared = options.workerData as Shared;
      worker = new NodeWorkerThreads.Worker(source, options);
      return worker;
    },
  });
  wait.start();
  if (shared === undefined || worker === undefined) return yield* Effect.die("no worker");
  const { published, slots } = shared;
  return {
    wait,
    worker,
    sleepUntilPublished: () => Atomics.wait(published, 0, 0, 20_000),
    computeUntilPublished: (text: string) => {
      const decoder = new TextDecoder();
      while (!decoder.decode(slots.slice()).includes(text));
    },
  };
});

const onLinux = it.live.skipIf(HostProcess.Platform.defaultValue() !== "linux");

describe("MainThreadWait", () => {
  onLinux("names a wait for another thread", () =>
    Effect.gen(function* () {
      const { wait, sleepUntilPublished } = yield* watched(20);
      assert.strictEqual(sleepUntilPublished(), "ok");
      const channels = Object.keys(wait.take()?.waitedMs ?? {});
      assert.isNotEmpty(channels);
      for (const channel of channels) assert.match(channel, /^S:/);
    }).pipe(Effect.scoped),
  );

  onLinux("tells computing from waiting, and adds late periods up until they are taken", () =>
    Effect.gen(function* () {
      const { wait, sleepUntilPublished, computeUntilPublished } = yield* watched(20);
      sleepUntilPublished();
      wait.beat();
      computeUntilPublished('"cpu"');
      const channels = Object.keys(wait.take()?.waitedMs ?? {});
      assert.include(channels, "cpu");
      assert.isTrue(channels.some((channel) => channel.startsWith("S:")));
    }).pipe(Effect.scoped),
  );

  onLinux("reports nothing while the timer is not late", () =>
    Effect.gen(function* () {
      const { wait, worker } = yield* watched(3_600_000);
      yield* Effect.promise(() => new Promise((done) => worker.once("online", done)));
      wait.beat();
      assert.isUndefined(wait.take());
    }).pipe(Effect.scoped),
  );

  onLinux("stays silent when the worker cannot start", () =>
    Effect.gen(function* () {
      const wait = yield* MainThreadWait.make({
        lateMs: 1,
        startWorker: () => {
          throw new Error("no threads left");
        },
      });
      wait.start();
      wait.beat();
      assert.isUndefined(wait.take());
    }).pipe(Effect.scoped),
  );

  onLinux("starts one worker, and none before it is asked to", () =>
    Effect.gen(function* () {
      let workers = 0;
      const wait = yield* MainThreadWait.make({
        lateMs: 3_600_000,
        startWorker: (source, options) => {
          workers++;
          return new NodeWorkerThreads.Worker(source, options);
        },
      });
      wait.beat();
      assert.isUndefined(wait.take());
      assert.strictEqual(workers, 0);
      wait.start();
      wait.start();
      assert.strictEqual(workers, 1);
    }).pipe(Effect.scoped),
  );

  onLinux("outlives a worker that crashes", () =>
    Effect.gen(function* () {
      let exited: Promise<unknown> = Promise.resolve();
      const wait = yield* MainThreadWait.make({
        lateMs: 1,
        startWorker: (_source, options) => {
          const worker = new NodeWorkerThreads.Worker("throw new Error('crash')", options);
          exited = new Promise((done) => worker.once("exit", done));
          return worker;
        },
      });
      wait.start();
      yield* Effect.promise(() => exited);
      wait.beat();
      assert.isUndefined(wait.take());
    }).pipe(Effect.scoped),
  );

  onLinux("does not keep the process alive", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const source = JSON.stringify(rawAsset("observability/mainThreadWait.raw.cjs"));
      const script = `
        const { Worker } = require("node:worker_threads");
        const shared = (bytes) => new SharedArrayBuffer(bytes);
        const worker = new Worker(${source}, { eval: true, workerData: {
          beat: new Int32Array(shared(4)), published: new Int32Array(shared(4)),
          slots: new Uint8Array(shared(2048)), lateMs: 5, lookMs: 5, lateLookMs: 5,
        } });
        worker.once("online", () => worker.unref());`;
      const code = yield* spawner.exitCode(ChildProcess.make(process.execPath, ["-e", script]));
      assert.strictEqual(code, 0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("starts no worker on other systems", () =>
    Effect.gen(function* () {
      for (const platform of ["darwin", "win32"] as const) {
        let workers = 0;
        const wait = yield* MainThreadWait.make({
          lateMs: 1,
          startWorker: () => {
            workers++;
            throw new Error("unexpected");
          },
        }).pipe(Effect.provideService(HostProcess.Platform, platform));
        wait.start();
        wait.beat();
        assert.isUndefined(wait.take());
        assert.strictEqual(workers, 0);
      }
    }).pipe(Effect.scoped),
  );

  it("lets only numbers and kernel function names through", () => {
    assert.isUndefined(MainThreadWait.decodeMainThreadWait('{"waitedMs":'));
    assert.isUndefined(MainThreadWait.decodeMainThreadWait('{"waitedMs":{"cpu":"secret"}}'));
    assert.deepStrictEqual(
      MainThreadWait.decodeMainThreadWait(
        JSON.stringify({
          waitedMs: { cpu: 10.4, "S:futex_wait_queue": 20, "/home/someone": 5, "D:a b": 5 },
          mainCpuMs: 9.6,
          ioStallMs: -1,
          command: "node secret",
        }),
      ),
      { waitedMs: { cpu: 10, "S:futex_wait_queue": 20 }, mainCpuMs: 10, ioStallMs: 0 },
    );
  });
});

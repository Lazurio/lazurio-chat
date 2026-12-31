import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { type EventLoopReadings, layerWith, makeLagTracker } from "./EventLoopMonitor.ts";

describe("makeLagTracker", () => {
  it("reports a stall that starts right after an on-demand sample", () => {
    const lag = makeLagTracker(1_000, 0);
    for (let now = 1_000; now <= 20_000; now += 1_000) lag.tick(now);
    // A connecting client samples, then the loop blocks until the scheduled sample runs.
    assert.strictEqual(lag.take(20_000), 0);
    assert.strictEqual(lag.take(35_200), 14_200);
    lag.tick(35_210);
    assert.strictEqual(lag.take(36_000), 0);
  });
});

const stalled: EventLoopReadings = {
  delayMaxMs: 4_000,
  activeMs: 5_000,
  utilization: 0.2,
  usage: {
    userCPUTime: 0,
    systemCPUTime: 0,
    majorPageFault: 0,
    minorPageFault: 0,
    involuntaryContextSwitches: 0,
  },
  rssBytes: 0,
  heapUsedBytes: 0,
  elapsedMs: 30_000,
  loadAverage: 1,
  cpuCount: 4,
};

describe("stall log", () => {
  it.effect("adds the reason to a stall, and works without one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const filePath = `${directory}/event-loop-stalls.ndjson`;
      const reasons: Array<EventLoopReadings["reason"]> = [
        undefined, // The first sample after start is not logged.
        { waitedMs: { "S:futex_wait_queue": 2_700 }, spanSilenceMs: 4_100, spanBefore: "ended X" },
        undefined,
      ];
      const sample = Effect.sync(() => {
        const reason = reasons.shift();
        return reason === undefined ? stalled : { ...stalled, reason };
      });
      yield* Layer.build(layerWith(Effect.succeed(sample), { filePath, maxBytes: 10_000 }));
      yield* TestClock.adjust("90 seconds");
      const lines = (yield* fs.readFileString(filePath)).trim().split("\n");
      assert.strictEqual(lines.length, 2);
      assert.include(lines[0], '"delayMaxMs":4000');
      assert.include(
        lines[0],
        '"waitedMs":{"S:futex_wait_queue":2700},"spanSilenceMs":4100,"spanBefore":"ended X"',
      );
      assert.notInclude(lines[1], "waitedMs");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

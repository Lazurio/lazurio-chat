import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";

import * as HeapAttribution from "./HeapAttribution.ts";
import * as SpanSilence from "./SpanSilence.ts";

const tracked = () => {
  let at = 0;
  const spans = SpanSilence.make(() => at);
  return { spans, moveTo: (time: number) => (at = time) };
};

describe("SpanSilence", () => {
  it("names the span events around the longest silence", () => {
    const { spans, moveTo } = tracked();
    moveTo(100);
    spans.event("ProjectStore.list", false);
    moveTo(200);
    spans.event("ProjectStore.list", true);
    moveTo(300);
    spans.event("Transcript.fork", false);
    moveTo(5_300);
    spans.event("Transcript.fork", true);
    moveTo(5_400);
    assert.deepStrictEqual(spans.take(), {
      spanSilenceMs: 5_000,
      spanBefore: "started Transcript.fork",
      spanAfter: "Transcript.fork",
    });
  });

  it("counts a silence that has not ended yet", () => {
    const { spans, moveTo } = tracked();
    moveTo(10);
    spans.event("Usage.parse", true);
    moveTo(4_010);
    assert.deepStrictEqual(spans.take(), { spanSilenceMs: 4_000, spanBefore: "ended Usage.parse" });
  });

  it("starts over after a take and still knows the last event", () => {
    const { spans, moveTo } = tracked();
    moveTo(10);
    spans.event("Usage.parse", false);
    moveTo(9_000);
    spans.take();
    moveTo(9_500);
    assert.deepStrictEqual(spans.take(), {
      spanSilenceMs: 500,
      spanBefore: "started Usage.parse",
    });
  });

  it("keeps names that are not code out of the report", () => {
    for (const name of ["/home/someone/file", "GET https://example.com", "a b", "x".repeat(200)]) {
      const { spans, moveTo } = tracked();
      spans.event(name, false);
      moveTo(1_000);
      spans.event(name, true);
      assert.deepStrictEqual(spans.take(), {
        spanSilenceMs: 1_000,
        spanBefore: "started other",
        spanAfter: "other",
      });
    }
  });

  it.effect("hears the server's spans", () =>
    Effect.gen(function* () {
      const plain = Tracer.make({ span: (options) => new Tracer.NativeSpan(options) });
      const { tracer } = yield* HeapAttribution.make(plain, () => 0);
      yield* Effect.void.pipe(Effect.withSpan("Lab.work"), Effect.withTracer(tracer));
      SpanSilence.serverSpans.take();
      assert.strictEqual(SpanSilence.serverSpans.take().spanBefore, "ended Lab.work");
    }),
  );
});

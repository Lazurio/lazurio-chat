import * as NodePerfHooks from "node:perf_hooks";

// Span names are written in code. Anything that does not look like it, such as a path, stays out.
const SPAN_NAME = /^[A-Za-z][\w.:$-]{0,79}$/;
const publicName = (name: string) => (SPAN_NAME.test(name) ? name : "other");

export interface SpanSilenceReport {
  /** Longest time without a span starting or ending. */
  readonly spanSilenceMs: number;
  /** The last span event before it: work that blocks the loop usually follows from it. */
  readonly spanBefore?: string;
  readonly spanAfter?: string;
}

/**
 * Remembers the longest silence between span events. Code that computes for seconds starts and
 * ends no span, so the event before the silence is the best cheap hint at it. A hint, not proof:
 * code without spans, or another fiber's event in between, names a neighbour.
 */
export const make = (now: () => number = () => NodePerfHooks.performance.now()) => {
  let lastAt = now();
  let lastEnded = false;
  let last: string | undefined;
  let from = lastAt;
  let longestMs = 0;
  let before: string | undefined;
  let beforeEnded = false;
  let after: string | undefined;

  const measure = (at: number, name: string | undefined) => {
    const silentMs = at - Math.max(lastAt, from);
    if (silentMs <= longestMs) return;
    longestMs = silentMs;
    before = last;
    beforeEnded = lastEnded;
    after = name;
  };

  return {
    event: (name: string, ended: boolean) => {
      const at = now();
      measure(at, name);
      lastAt = at;
      last = name;
      lastEnded = ended;
    },
    /** The longest silence since the last call. */
    take: (): SpanSilenceReport => {
      const at = now();
      measure(at, undefined);
      const report = {
        spanSilenceMs: Math.round(longestMs),
        ...(before === undefined
          ? {}
          : { spanBefore: `${beforeEnded ? "ended" : "started"} ${publicName(before)}` }),
        ...(after === undefined ? {} : { spanAfter: publicName(after) }),
      };
      from = at;
      longestMs = 0;
      before = after = undefined;
      return report;
    },
  };
};

/** Fed by the server's tracer, read by the event loop monitor when its timer is late. */
export const serverSpans = make();

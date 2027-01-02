// Reads what the server's main thread waits for while its timer is late. That thread cannot look
// itself, so this worker reads /proc and leaves the answer in shared memory. Linux only.
const { workerData } = require("node:worker_threads");
const NodeFS = require("node:fs");

const { beat, published, slots, lateMs, lookMs, lateLookMs } = workerData;
const MAX_CHANNELS = 8;
const encoder = new TextEncoder();
const slotBytes = slots.length / 2;
const read = (path) => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
const main = `/proc/self/task/${process.pid}`;
const cgroup = /^0::(\/.*)$/m.exec(read("/proc/self/cgroup"))?.[1];
const stalledUs = (kind) =>
  cgroup === undefined
    ? NaN
    : Number(
        /^some .*\btotal=(\d+)/m.exec(read(`/sys/fs/cgroup${cgroup}/${kind}.pressure`))?.[1] ?? NaN,
      );
const counters = () => {
  const [ranNs = NaN, queuedNs = NaN] = read(`${main}/schedstat`).split(" ").map(Number);
  return {
    mainCpuMs: ranNs / 1e6,
    cpuQueueMs: queuedNs / 1e6,
    memoryStallMs: stalledUs("memory") / 1000,
    ioStallMs: stalledUs("io") / 1000,
    hostCompactions: Number(/^compact_stall (\d+)/m.exec(read("/proc/vmstat"))?.[1] ?? NaN),
  };
};

let seen = Atomics.load(beat, 0);
let seenAt = performance.now();
// Late periods since the main thread last took an answer.
let total;
let episode;
let slot = 0;

const look = () => {
  const now = performance.now();
  const current = Atomics.load(beat, 0);
  if (current !== seen) {
    seen = current;
    seenAt = now;
    episode = undefined;
  }
  const late = now - seenAt > lateMs;
  if (late) {
    if (total === undefined || (total.published && Atomics.load(published, 0) === 0)) {
      total = { published: false, waitedMs: {}, sums: {} };
      episode = undefined;
    }
    // Counters start here, not before: a healthy server then costs no reads at all.
    episode ??= { at: now, from: counters(), sums: { ...total.sums } };
    // `R` runs or waits for a CPU; other states sleep in the named kernel function.
    const state = /\) ([A-Za-z]) /.exec(read(`${main}/stat`))?.[1] ?? "unknown";
    const channel = state === "R" ? "cpu" : `${state}:${read(`${main}/wchan`)}`;
    const { waitedMs, sums } = total;
    if (channel in waitedMs || Object.keys(waitedMs).length < MAX_CHANNELS) {
      waitedMs[channel] = (waitedMs[channel] ?? 0) + Math.min(now - episode.at, lateLookMs * 10);
    }
    episode.at = now;
    const to = counters();
    for (const [name, value] of Object.entries(to)) {
      const grown = value - episode.from[name];
      // Unreadable on this kernel, or outside cgroup v2: leave it out instead of reporting zero.
      if (Number.isFinite(grown)) sums[name] = (episode.sums[name] ?? 0) + grown;
    }
    const answer = encoder.encode(JSON.stringify({ waitedMs, ...sums }));
    if (answer.length <= slotBytes) {
      // The main thread may be reading the other slot right now.
      slot = 1 - slot;
      slots.fill(32, slot * slotBytes, (slot + 1) * slotBytes);
      slots.set(answer, slot * slotBytes);
      Atomics.store(published, 0, slot + 1);
      Atomics.notify(published, 0);
      total.published = true;
    }
  }
  setTimeout(look, late ? lateLookMs : lookMs);
};
look();

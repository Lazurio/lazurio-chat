// oxlint-disable effecttsgo/node-builtin-import -- Reads /proc and runs its threads outside the Effect runtime, as the SQLite client does.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeWorkerThreads from "node:worker_threads";

/**
 * A migration reads a whole table one page at a time. While the database fits in memory, upstream's
 * prefetch covers that. When it does not, every page waits for the disk, and Chat is unavailable for
 * minutes. Here a few threads read the same rows a little ahead of the step, so that it finds them in
 * the system's file cache. They only read: with every one of them failing, the step runs as upstream's.
 */

const MiB = 1024 * 1024;
const P = "orchestration_v2_projection_";

interface Read {
  /** Part of the statement that reads the table. The readers start with it, so the two stay together. */
  readonly during: string;
  readonly table: string;
  readonly rowid: "rowid" | "sequence";
  /** Touches the pages that the statement will touch in each row. */
  readonly touch: string;
}

// A large value is loaded whole to search it, and every thread would hold one.
const search = `CASE WHEN octet_length(payload_json) < 1000000 THEN instr(payload_json, 'image') END`;
const read = (during: string, table: string, touch: string): Read => ({
  during,
  table,
  rowid: table === "orchestration_events" ? "sequence" : "rowid",
  touch,
});

/** The migrations that read a large table from end to end, and what they read, in their order. */
export const READS: Readonly<Record<number, ReadonlyArray<Read>>> = {
  133: [
    read(
      `FROM ${P}turn_items`,
      `${P}turn_items`,
      `CASE WHEN type = 'dynamic_tool' THEN ${search} END`,
    ),
    read(
      "FROM orchestration_events",
      "orchestration_events",
      `CASE WHEN application_event_version = 2 AND event_type = 'turn-item.updated' THEN ${search} END`,
    ),
  ],
  134: [read(`FROM ${P}messages`, `${P}messages`, search)],
  // This column follows the payload, so finding it walks through all of the row's pages.
  139: [
    read(`${P}turn_items_window_ordinal_idx`, `${P}turn_items`, "inline_work_output"),
    read(`${P}turn_items_fold_run_idx`, `${P}turn_items`, "inline_work_output"),
    read(`${P}nodes_root_idx`, `${P}nodes`, "root_node_id"),
  ],
  153: [
    read(
      "orchestration_events_v2_run_updated_idx",
      "orchestration_events",
      "application_event_version",
    ),
  ],
  157: [read(`${P}runs_fresh_context_idx`, `${P}runs`, search)],
  163: [read(`FROM ${P}messages`, `${P}messages`, search)],
  168: [read(`UPDATE ${P}runs`, `${P}runs`, search)],
  185: [read("CREATE INDEX idx_orch_events_command_id", "orchestration_events", "command_id")],
};

const readNumber = (file: string) => {
  try {
    const text = NodeFS.readFileSync(file, "utf8").trim();
    return text === "max" ? Infinity : Number(text);
  } catch {
    return undefined;
  }
};

/** What the tightest cgroup v2 limit above this process leaves; its file cache can be given up. */
const cgroupAvailable = () => {
  const root = "/sys/fs/cgroup";
  let available = Infinity;
  try {
    const path = /^0::(.*)$/m.exec(NodeFS.readFileSync("/proc/self/cgroup", "utf8"))?.[1];
    if (path === undefined) return available;
    for (let dir = NodePath.join(root, path); dir.startsWith(root); dir = NodePath.dirname(dir)) {
      const limit = Math.min(
        readNumber(`${dir}/memory.max`) ?? Infinity,
        readNumber(`${dir}/memory.high`) ?? Infinity,
      );
      if (!Number.isFinite(limit)) continue;
      const stat = NodeFS.readFileSync(`${dir}/memory.stat`, "utf8");
      const cache = [...stat.matchAll(/^(?:in)?active_file (\d+)$/gm)];
      const used = readNumber(`${dir}/memory.current`) ?? 0;
      available = Math.min(available, limit - used + cache.reduce((sum, m) => sum + +m[1]!, 0));
    }
  } catch {
    // The caller has the machine's own number.
  }
  return available;
};

const measureAvailable = () => {
  const meminfo = NodeFS.readFileSync("/proc/meminfo", "utf8");
  const machine = Number(/^MemAvailable:\s+(\d+) kB$/m.exec(meminfo)?.[1]) * 1024;
  // Zero without a limit. Covers cgroup v1, which the walk above does not read.
  const limit = process.constrainedMemory();
  const ours = limit > 0 ? limit - process.memoryUsage.rss() : Infinity;
  return Math.min(machine, ours, cgroupAvailable());
};

export interface ReadAheadPlan {
  readonly readers: number;
  /** How far the readers may get ahead, so that what they read is still in memory when the step comes. */
  readonly leadBytes: number;
}

export const readAheadPlan = (
  fileBytes: number,
  availableBytes: number,
): ReadAheadPlan | undefined => {
  // Also false when a size is unknown. Without this much to spare, the threads could cost more than they give.
  if (!(availableBytes >= 512 * MiB && fileBytes > availableBytes * 0.75)) return undefined;
  return {
    readers: availableBytes < 1536 * MiB ? 8 : 16,
    leadBytes: Math.min(Math.floor(availableBytes / 8), 256 * MiB),
  };
};

export const ReadAheadPlanner = Context.Reference<(fileBytes: number) => ReadAheadPlan | undefined>(
  "t3/lazurio/migrationReadAhead/ReadAheadPlanner",
  {
    defaultValue: () => (fileBytes) => readAheadPlan(fileBytes, measureAvailable()),
  },
);

const STOPPED = 0;
const NEXT_CHUNK = 1;
const CHUNK_ROWS = 256;
// The chunks are counted in 32 bits. No table people have comes near.
const MAX_CHUNKS = 1e8;

// Inline, as the SQLite client's workers: bundles have no module files.
// Each statement is a read transaction of its own and is left after a quarter of a second, so that no
// snapshot holds back a checkpoint. The step's progress is what the process has read besides the readers.
const readerSource = `
const { workerData: w } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const { readFileSync } = require("node:fs");
const { state, bytes, table, rowid } = w;
const rchar = (who) => Number(/^rchar: (\\d+)$/m.exec(readFileSync("/proc/" + who + "/io", "latin1"))[1]);
const own = rchar("thread-self");
const tooFarAhead = () => {
  Atomics.store(bytes, w.reader, BigInt(rchar("thread-self") - own));
  let readers = 0;
  for (let i = 0; i < bytes.length; i++) readers += Number(Atomics.load(bytes, i));
  return 2 * readers - (rchar("self") - w.processBytes) > w.leadBytes;
};
const stopped = () => Atomics.load(state, ${STOPPED}) !== 0;
const db = new DatabaseSync(w.file, { readOnly: true });
try {
  db.exec("PRAGMA cache_size = -1024");
  const range = db.prepare("SELECT (SELECT MIN(" + rowid + ") FROM " + table + ") AS min, (SELECT MAX(" + rowid + ") FROM " + table + ") AS max").get();
  const chunks = Math.ceil((range.max - range.min + 1) / ${CHUNK_ROWS});
  // Outside WAL a reader would block the step's commit.
  if (range.max !== null && chunks < ${MAX_CHUNKS} && db.prepare("PRAGMA journal_mode").get().journal_mode === "wal") {
    const rows = db.prepare("SELECT " + rowid + " AS id, " + w.touch + " FROM " + table + " WHERE " + rowid + " BETWEEN ? AND ? ORDER BY " + rowid);
    while (!stopped()) {
      const chunk = Atomics.add(state, ${NEXT_CHUNK}, 1);
      if (chunk >= chunks) break;
      let from = range.min + chunk * ${CHUNK_ROWS};
      const to = from + ${CHUNK_ROWS - 1};
      while (from <= to && !stopped()) {
        if (tooFarAhead()) {
          Atomics.wait(state, ${STOPPED}, 0, 5);
          continue;
        }
        const until = performance.now() + 250;
        let last = to;
        for (const row of rows.iterate(from, to)) {
          if (stopped() || performance.now() > until) {
            last = row.id;
            break;
          }
        }
        from = last + 1;
      }
    }
  }
} finally {
  db.close();
}
`;

/** Every reader thread of this process that has not ended. */
const live = new Set<NodeWorkerThreads.Worker>();

interface Readers {
  readonly stop: () => void;
  /** Resolves once the threads have ended, or after a second: one can be waiting for a very slow disk. */
  readonly ended: () => Promise<void>;
}

const startReaders = (
  file: string,
  { readers, leadBytes }: ReadAheadPlan,
  { table, rowid, touch }: Read,
): Readers => {
  const state = new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT));
  const bytes = new BigInt64Array(new SharedArrayBuffer(readers * BigInt64Array.BYTES_PER_ELEMENT));
  const exits: Array<Promise<void>> = [];
  try {
    const io = NodeFS.readFileSync("/proc/self/io", "utf8");
    const processBytes = Number(/^rchar: (\d+)$/m.exec(io)![1]);
    for (let reader = 0; reader < readers; reader++) {
      const worker = new NodeWorkerThreads.Worker(readerSource, {
        eval: true,
        workerData: { file, table, rowid, touch, state, bytes, reader, leadBytes, processBytes },
        resourceLimits: { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 2 },
      });
      // A reader that fails has only made the step slower.
      worker.on("error", () => {});
      live.add(worker);
      exits.push(
        new Promise((resolve) =>
          worker.once("exit", () => {
            live.delete(worker);
            resolve();
          }),
        ),
      );
    }
  } catch {
    // The threads that did start are enough.
  }
  return {
    stop: () => {
      Atomics.store(state, STOPPED, 1);
      Atomics.notify(state, STOPPED);
    },
    ended: async () => {
      const patience = new AbortController();
      const second = NodeTimersPromises.setTimeout(1000, undefined, { signal: patience.signal });
      await Promise.race([Promise.all(exits), second.catch(() => {})]);
      patience.abort();
    },
  };
};

const plan = Effect.fn("migrationReadAhead.plan")(function* (id: number) {
  if ((yield* HostProcess.Platform) !== "linux") return undefined;
  const planner = yield* ReadAheadPlanner;
  const sql = yield* SqlClient.SqlClient;
  const [db] = yield* sql<{ file: string; bytes: number }>`
    SELECT file, page_count * page_size AS bytes
    FROM pragma_database_list, pragma_page_count, pragma_page_size
    WHERE name = 'main'
  `;
  const plan = db?.file ? planner(db.bytes) : undefined;
  if (plan === undefined) return undefined;
  yield* Effect.logInfo("Reading ahead of a database migration", { migration: id, ...plan });
  return { file: db!.file, plan };
});

/** Runs one migration step, with readers ahead of it when the database is too large for memory. */
export const withReadAhead = <A, E, R>(id: number, step: Effect.Effect<A, E, R>) => {
  const reads = READS[id];
  if (reads === undefined) return step;
  return Effect.gen(function* () {
    const target = yield* plan(id).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("Migration step runs without read-ahead", cause).pipe(Effect.as(undefined)),
      ),
    );
    if (target === undefined) return yield* step;

    let next = 0;
    let over = false;
    let readers: Readers | undefined;
    const stop = Effect.sync(() => {
      over = true;
      readers?.stop();
    });
    // Sees each statement before it runs and passes it on unchanged.
    const follow: Statement.Transformer = (statement) => {
      const read = reads[next];
      if (read === undefined || !statement.compile()[0].includes(read.during)) {
        return Effect.succeed(statement);
      }
      next++;
      readers?.stop();
      return Effect.promise(async () => {
        await readers?.ended();
        // Never more than one set of threads, even when an earlier one hangs.
        if (!over && live.size === 0) readers = startReaders(target.file, target.plan, read);
        return statement;
      });
    };
    return yield* Effect.raceFirst(
      Effect.provideService(step, Statement.CurrentTransformer, follow),
      // The statement that is running cannot be interrupted. This is, at once, and with it the readers.
      Effect.never.pipe(Effect.onInterrupt(() => stop)),
    ).pipe(
      Effect.ensuring(
        Effect.andThen(
          stop,
          Effect.promise(async () => readers?.ended()),
        ),
      ),
    );
  });
};

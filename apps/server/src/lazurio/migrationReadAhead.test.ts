// oxlint-disable effecttsgo/node-builtin-import -- Counts this process's threads and prepares files outside the code under test.
import { assert, describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { BUILD_MIGRATION_HEAD, runMigrations } from "../persistence/Migrations.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { readAheadPlan, ReadAheadPlanner, READS, withReadAhead } from "./migrationReadAhead.ts";

const GiB = 1024 ** 3;
const plan = { readers: 4, leadBytes: 64 * 1024 * 1024 };
/** Starts the readers as step 139 does: they follow the statement that names its first index. */
const firstStatement = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`SELECT 'orchestration_v2_projection_turn_items_window_ordinal_idx' AS name`;
});
/** The readers are threads of this process, and nothing else reports that one has ended. */
const threadsLeft = (count: number) =>
  Effect.promise(() => expect.poll(threads, { timeout: 10_000 }).toBeLessThanOrEqual(count));
const threads = () => NodeFS.readdirSync("/proc/self/task").length;

/** A database of the older line: schema 130, with rows of every kind that the read steps look at. */
const olderDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "read-ahead-" }), "a.sqlite");
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA journal_mode = WAL`;
    yield* runMigrations({ toMigrationInclusive: 130 });
    const rows = (insert: string) =>
      sql.unsafe(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) ${insert}`,
      );
    const image = `'{"type":"dynamic_tool","toolName":"Read","input":{},"output":{"type":"image","file":{"base64":"' || hex(zeroblob(3000)) || '","type":"image/png"}}}'`;
    yield* rows(`
      INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, run_id, node_id, ordinal, type, status, updated_at, payload_json)
      SELECT 'item-' || (i * 7919 % 3001), 'thread-' || i % 20, 'run-' || i % 300, 'node-' || i, i,
             CASE i % 3 WHEN 0 THEN 'dynamic_tool' ELSE 'reasoning' END, 'completed', '2026-10-06',
             CASE WHEN i % 30 = 0 THEN ${image} ELSE '{"text":"' || hex(zeroblob(i % 4000)) || '"}' END
      FROM n`);
    yield* rows(`
      INSERT INTO orchestration_v2_projection_nodes
        (node_id, thread_id, run_id, root_node_id, kind, status, payload_json)
      SELECT 'node-' || i, 'thread-' || i % 20, 'run-' || i % 300, 'node-' || i % 300, 'tool_call',
             'completed', '{}' FROM n`);
    yield* rows(`
      INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
      SELECT 'message-' || i, 'thread-' || i % 20, 'run-' || i % 300, 'assistant', 0, '2026-10-06',
             '2026-10-06', json_object('text', 'see [v1\\.' || i || '](https://e.test) 漢字検索') FROM n`);
    yield* rows(`
      INSERT INTO orchestration_events
        (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind,
         payload_json, metadata_json, application_event_version)
      SELECT 'event-' || i, 'thread', 'thread-' || i % 20, i,
             CASE i % 2 WHEN 0 THEN 'turn-item.updated' ELSE 'run.updated' END, '2026-10-06',
             'provider', CASE WHEN i % 30 = 0 THEN ${image} ELSE '{"type":"reasoning"}' END, '{}', 2
      FROM n`);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: file })));
  return file;
});

/** Everything but the time at which each migration was recorded. */
const contents = (file: string) => {
  const db = new NodeSqlite.DatabaseSync(file);
  try {
    const schema = db.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY 1, 2").all();
    const tables = schema.filter((entry) => entry.type === "table" && entry.sql !== null);
    const search = tables.filter((entry) => /USING fts5/i.test(String(entry.sql)));
    for (const { name } of search) {
      db.exec(`INSERT INTO "${name}"("${name}") VALUES ('integrity-check')`);
      db.exec(`CREATE VIRTUAL TABLE temp."v_${name}" USING fts5vocab(main, "${name}", 'instance')`);
    }
    return {
      schema,
      rows: tables
        .filter(({ name }) => name !== "effect_sql_migrations")
        // The search tables and the ones they keep themselves are compared by their terms.
        .filter(({ name }) => !search.some((table) => String(name).startsWith(String(table.name))))
        .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
      terms: search.map(({ name }) => db.prepare(`SELECT * FROM temp."v_${name}"`).all()),
      migrations: db.prepare("SELECT migration_id, name FROM effect_sql_migrations").all(),
      foreignKeys: db.prepare("PRAGMA foreign_key_check").all(),
      integrity: db.prepare("PRAGMA integrity_check").all(),
    };
  } finally {
    db.close();
  }
};

const migrated = (file: string, planner: typeof ReadAheadPlanner.Service) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`;
  }).pipe(
    Effect.provide(Sqlite.layerFromPath(file)),
    Effect.provideService(ReadAheadPlanner, planner),
    Effect.scoped,
  );

describe("readAheadPlan", () => {
  it("reads ahead only of a database that does not fit in the available memory", () => {
    assert.isUndefined(readAheadPlan(1 * GiB, 8 * GiB));
    assert.isUndefined(readAheadPlan(6 * GiB, 8 * GiB));
    assert.isDefined(readAheadPlan(6 * GiB + 1, 8 * GiB));
    assert.isDefined(readAheadPlan(15 * GiB, 8 * GiB));
  });

  it("stays bounded, and off where memory is short or unknown", () => {
    assert.deepStrictEqual(readAheadPlan(500 * GiB, 64 * GiB), {
      readers: 16,
      leadBytes: GiB / 4,
    });
    assert.deepStrictEqual(readAheadPlan(15 * GiB, 1 * GiB), { readers: 8, leadBytes: GiB / 8 });
    assert.isUndefined(readAheadPlan(15 * GiB, 0.4 * GiB));
    assert.isUndefined(readAheadPlan(15 * GiB, Number.NaN));
  });
});

describe.runIf(HostProcess.Platform.defaultValue() === "linux")("withReadAhead", () => {
  const files = it.layer(NodeServices.layer);

  files((it) => {
    it.effect("leaves the same database as the steps alone", () =>
      Effect.gen(function* () {
        const file = yield* olderDatabase;
        const plain = `${file}.plain`;
        NodeFS.copyFileSync(file, plain);
        let planned = 0;
        yield* migrated(plain, () => undefined);
        const before = threads();
        const [head] = yield* migrated(file, () => (planned++, plan));
        assert.strictEqual(head!.id, BUILD_MIGRATION_HEAD);
        assert.strictEqual(planned, 8);
        yield* threadsLeft(before);
        const [actual, expected] = [contents(file), contents(plain)];
        assert.deepStrictEqual(actual, expected);
        assert.deepStrictEqual(actual.integrity, [{ integrity_check: "ok" }] as never);
        // The migrated database is opened again without a look at its size.
        yield* migrated(file, () => (planned++, plan));
        assert.strictEqual(planned, 8);
      }),
    );

    it.effect("knows the statements and the columns of the steps it follows", () =>
      Effect.gen(function* () {
        const db = new NodeSqlite.DatabaseSync(yield* olderDatabase);
        const steps = NodePath.join(import.meta.dirname, "../persistence/Migrations");
        for (const [id, reads] of Object.entries(READS)) {
          const file = NodeFS.readdirSync(steps).find(
            (name) => name.startsWith(`${id}_`) && !name.endsWith(".test.ts"),
          );
          const step = NodeFS.readFileSync(NodePath.join(steps, file!), "utf8");
          for (const { during, table, rowid, touch } of reads) {
            assert.include(step, during);
            assert.isArray(db.prepare(`SELECT ${rowid}, ${touch} FROM ${table}`).all());
          }
        }
        db.close();
      }),
    );

    it.effect("migrates without readers when they cannot be planned", () =>
      Effect.gen(function* () {
        const file = yield* olderDatabase;
        const [head] = yield* migrated(file, () => {
          throw new Error("no /proc");
        });
        assert.strictEqual(head!.id, BUILD_MIGRATION_HEAD);
      }),
    );

    it.effect("keeps the result of a step whose readers all fail", () =>
      Effect.gen(function* () {
        const file = yield* olderDatabase;
        const before = threads();
        const result = yield* withReadAhead(
          139,
          Effect.gen(function* () {
            // The readers open the file by its name, which is gone.
            NodeFS.renameSync(file, `${file}.moved`);
            yield* firstStatement;
            yield* threadsLeft(before);
            return "done";
          }),
        ).pipe(
          Effect.provideService(ReadAheadPlanner, () => plan),
          Effect.provide(NodeSqliteClient.layer({ filename: file })),
        );
        assert.strictEqual(result, "done");
      }),
    );

    it.effect("passes on the failure of a step and ends its readers", () =>
      Effect.gen(function* () {
        const file = yield* olderDatabase;
        const before = threads();
        let running = 0;
        const exit = yield* withReadAhead(
          139,
          Effect.gen(function* () {
            yield* firstStatement;
            running = threads();
            return yield* Effect.fail("disk full");
          }),
        ).pipe(
          Effect.provideService(ReadAheadPlanner, () => plan),
          Effect.provide(NodeSqliteClient.layer({ filename: file })),
          Effect.exit,
        );
        assert.deepStrictEqual(exit, Exit.fail("disk full"));
        assert.isAtLeast(running, before + plan.readers);
        yield* threadsLeft(before);
      }),
    );

    it.effect("ends the readers as soon as the server is asked to stop", () =>
      Effect.gen(function* () {
        const file = yield* olderDatabase;
        const before = threads();
        const started = yield* Deferred.make<void>();
        let finish = () => {};
        // As a statement the writer is executing: it runs to its end whoever asks.
        const statement = Effect.uninterruptible(
          Effect.andThen(
            Deferred.succeed(started, undefined),
            Effect.promise(() => new Promise<void>((resolve) => (finish = resolve))),
          ),
        );
        // No lead: the readers wait for the step for as long as nobody stops them.
        const running = yield* withReadAhead(139, Effect.andThen(firstStatement, statement)).pipe(
          Effect.provideService(ReadAheadPlanner, () => ({ readers: 4, leadBytes: 0 })),
          Effect.provide(NodeSqliteClient.layer({ filename: file })),
          Effect.forkChild,
        );
        yield* Deferred.await(started);
        assert.isAtLeast(threads(), before + 4);
        const stopping = yield* Effect.forkChild(Fiber.interrupt(running));
        yield* threadsLeft(before);
        assert.isUndefined(running.pollUnsafe());
        finish();
        yield* Fiber.join(stopping);
      }),
    );
  });
});

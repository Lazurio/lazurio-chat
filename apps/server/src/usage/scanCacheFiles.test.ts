import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import {
  keepPrevious,
  parseScanCache,
  previousPath,
  readScanCache,
  restoresFully,
  writeVerified,
} from "./scanCacheFiles.ts";
import { makeScanCacheWriter, type CachedFile, type ScanCache } from "./usageScanCache.ts";
import { TEST_FORMAT_MAP } from "./usageTestFormats.ts";

const record = (key: string, timestampMs = 1_786_000_000_000): UsageRecord => ({
  provider: "claude",
  timestampMs,
  model: "claude-fable-5",
  sessionId: "session-a",
  totals: {
    uncachedInputTokens: 2,
    cachedInputTokens: 1000,
    cacheCreationTokens: 10,
    outputTokens: 50,
    reasoningTokens: 0,
  },
  reportedCostUsd: null,
  speed: "standard",
  dedupeKey: key,
});

const file = (records: readonly UsageRecord[]): CachedFile => ({
  size: 10,
  mtimeMs: 20,
  provider: "claude",
  records,
  tailRecords: [],
  malformedRecords: [],
  position: { resumeOffset: 120, guardLength: 64, guardHash: 7, state: null },
});

const history = (files: number, rows: number): ScanCache =>
  new Map(
    Array.from({ length: files }, (_, index) => [
      `/odd ,"path"\n${index}.jsonl`,
      file(Array.from({ length: rows }, (_, row) => record(`ž\n${index}:${row}`))),
    ]),
  );
const save = (cache: ScanCache) => [...makeScanCacheWriter()(cache, { baseId: "base" })].join("");

describe("scan cache files", () => {
  it.effect("loads a saved history in slices exactly as whole", () =>
    Effect.gen(function* () {
      // Below one slice, across many slices, and empty.
      for (const cache of [history(3, 2), history(40, 400), history(0, 0)]) {
        const raw = save(cache);
        const loaded = yield* parseScanCache(Buffer.from(raw), TEST_FORMAT_MAP);
        assert.deepStrictEqual([...loaded.files], [...cache]);
        assert.isTrue(loaded.complete);
        assert.strictEqual(loaded.id, "base");
        // Saved by a version that put everything on one line.
        const old = yield* parseScanCache(Buffer.from(raw.replaceAll("\n", "")), TEST_FORMAT_MAP);
        assert.deepStrictEqual([...old.files], [...cache]);
        assert.isTrue(old.complete);
      }
    }),
  );

  it.effect("refuses a file cut off anywhere instead of reading a shorter history", () =>
    Effect.gen(function* () {
      const raw = Buffer.from(save(history(20, 3)));
      const cuts = Array.from({ length: raw.length }, (_, at) => at).filter((at) => at % 41 === 0);
      for (const at of [...cuts, raw.length - 1]) {
        const cut = yield* Effect.exit(parseScanCache(raw.subarray(0, at), TEST_FORMAT_MAP));
        assert.isTrue(Exit.isFailure(cut), `cut at ${at}`);
      }
    }),
  );

  it.effect("notices an entry that would not come back from its saved form", () =>
    Effect.gen(function* () {
      assert.isTrue(yield* restoresFully(history(9, 700).values(), TEST_FORMAT_MAP));
      assert.isTrue(yield* restoresFully([], TEST_FORMAT_MAP));
      const lost = file([record("a"), record("b", Number.NaN)]);
      assert.isFalse(yield* restoresFully([...history(9, 700).values(), lost], TEST_FORMAT_MAP));
    }),
  );

  it.effect("tells a damaged or missing file from one that cannot be read", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      const target = (yield* Path.Path).join(directory, "cache.json");
      assert.isNull(yield* readScanCache(target, TEST_FORMAT_MAP));
      yield* fileSystem.writeFileString(target, "damaged");
      assert.isNull(yield* readScanCache(target, TEST_FORMAT_MAP));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("accepts a write only when the file reads back the same", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      const target = (yield* Path.Path).join(directory, "cache.json");
      yield* writeVerified(target, ["first ", "ž"]);
      yield* keepPrevious(target);
      // Also when an interrupted attempt left the previous name on the same file.
      yield* keepPrevious(target);
      yield* writeVerified(target, ["second"]);
      assert.strictEqual(yield* fileSystem.readFileString(target), "second");
      assert.strictEqual(yield* fileSystem.readFileString(previousPath(target)), "first ž");
      assert.lengthOf(yield* fileSystem.readDirectory(directory), 2);

      const failing = FileSystem.FileSystem.of({
        ...fileSystem,
        stream: () => Stream.make(new TextEncoder().encode("secons")),
      });
      const refused = yield* Effect.exit(
        writeVerified(target, ["second"]).pipe(
          Effect.provideService(FileSystem.FileSystem, failing),
        ),
      );
      assert.isTrue(Exit.isFailure(refused));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

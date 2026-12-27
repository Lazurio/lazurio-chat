// oxlint-disable-next-line effecttsgo/node-builtin-import -- An incremental digest over chunks while they are written and read back.
import * as NodeCrypto from "node:crypto";
import type { UsageProviderKind } from "@t3tools/contracts";
import type { TranscriptUsageFormat } from "@t3tools/provider-core/server/usage";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import {
  decodeScanCache,
  makeScanCacheWriter,
  makeStateValidators,
  SCAN_CACHE_FILES_START,
  type CachedFile,
  type ScanCache,
} from "./usageScanCache.ts";

/** Work between two yields stays near a few milliseconds, so other people's streams keep moving. */
const SLICE_BYTES = 256 * 1024;
const SLICE_ROWS = 2_000;
const NEWLINE = 10;

type Formats = ReadonlyMap<UsageProviderKind, TranscriptUsageFormat<unknown>>;

const decodeJsonObject = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

export const previousPath = (filePath: string) => `${filePath}.previous`;

/** A cache that could not be read waits under this name until a later load can read and merge it. */
const SET_ASIDE_PREFIX = "usage-scan-cache-unreadable-";
/** Each unreadable cache sets aside at most three files. */
const SET_ASIDE_LIMIT = 6;

/** The caches set aside in a directory that are readable now, and all their paths. */
export const readSetAside = Effect.fnUntraced(function* (directory: string, formats: Formats) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fileSystem
    .readDirectory(directory)
    .pipe(Effect.orElseSucceed((): readonly string[] => []));
  const waiting = names.filter((name) => name.startsWith(SET_ASIDE_PREFIX));
  const read = new Map<string, ScanCache>();
  for (const name of waiting) {
    const filePath = path.join(directory, name);
    const saved = yield* readScanCache(filePath, formats, 0).pipe(Effect.option);
    if (Option.isSome(saved)) read.set(filePath, saved.value?.files ?? new Map());
  }
  return { read, full: waiting.length - read.size >= SET_ASIDE_LIMIT };
});

/** Moves a cache out of the way of the next save, contents untouched. */
export const setAside = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const name = `${SET_ASIDE_PREFIX}${NodeCrypto.randomUUID()}.json`;
  yield* fileSystem
    .rename(filePath, path.join(path.dirname(filePath), name))
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
});

export class ScanCacheVerifyError extends Schema.TaggedError<ScanCacheVerifyError>()(
  "ScanCacheVerifyError",
  { filePath: Schema.String },
) {}

/**
 * Parses and decodes a saved cache. The writer puts each transcript on its own line, so a long
 * history loads in slices and never exists as one string. Caches without those lines load whole.
 */
export const parseScanCache = Effect.fnUntraced(function* (bytes: Uint8Array, formats: Formats) {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files: ScanCache = new Map();
  const validators = makeStateValidators(formats);
  let saved = 0;
  const add = (document: Record<string, unknown>) => {
    saved += Object.keys(document["files"] ?? {}).length;
    for (const [path, entry] of decodeScanCache(document, formats, validators)) {
      files.set(path, entry);
    }
  };

  const start = `${SCAN_CACHE_FILES_START}\n`;
  const tailAt = raw.lastIndexOf(NEWLINE) + 1;
  const sliced =
    raw.subarray(0, start.length).toString() === start &&
    raw.subarray(tailAt, tailAt + 2).toString() === "},";
  const document = yield* decodeJsonObject(
    sliced ? `{${raw.subarray(tailAt + 2).toString()}` : raw.toString(),
  );
  if (sliced) {
    for (let from = start.length; from < tailAt;) {
      yield* Effect.yieldNow;
      // Ends at the first line break past the slice size; the last one is just before the tail.
      const to = raw.indexOf(NEWLINE, Math.min(from + SLICE_BYTES, tailAt - 1));
      const lines = raw.subarray(raw[from] === 0x2c ? from + 1 : from, to).toString();
      add({ ...document, files: yield* decodeJsonObject(`{${lines}}`) });
      from = to + 1;
    }
  } else {
    add(document);
  }
  return {
    files,
    document,
    id: typeof document["baseId"] === "string" ? document["baseId"] : undefined,
    complete: saved === files.size,
  };
});

/** `null` when the file is missing or damaged. Fails when it exists but could not be read. */
export const readScanCache = Effect.fnUntraced(function* (
  filePath: string,
  formats: Formats,
  retries = 3,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const bytes = yield* fileSystem.readFile(filePath).pipe(
    Effect.retry({
      while: (error) => error.reason._tag !== "NotFound",
      schedule: Schedule.spaced("200 millis"),
      times: retries,
    }),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
  );
  if (bytes === null) return null;
  return yield* parseScanCache(bytes, formats).pipe(Effect.catchCause(() => Effect.succeed(null)));
});

/** Identifies the exact file at a path, or its absence. Every writer replaces files by rename. */
export const fileVersion = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.stat(filePath).pipe(
    Effect.map(
      (info) =>
        `${Option.getOrUndefined(info.ino)}:${info.size}:${Option.getOrUndefined(info.mtime)?.getTime()}`,
    ),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("missing")),
  );
});

/** Keeps the current file reachable under its previous name. A crash leaves the current one alone. */
export const keepPrevious = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const staged = `${previousPath(filePath)}.tmp`;
  yield* fileSystem.remove(staged, { force: true });
  yield* fileSystem
    .link(filePath, staged)
    .pipe(Effect.catch(() => fileSystem.copyFile(filePath, staged)));
  yield* fileSystem.rename(staged, previousPath(filePath));
  // Renaming between two links to one file does nothing and leaves both.
  yield* fileSystem.remove(staged, { force: true });
});

/** Writes atomically, then reads the file back and compares it. Returns the verified version. */
export const writeVerified = Effect.fnUntraced(function* (
  filePath: string,
  contents: Iterable<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const written = NodeCrypto.createHash("sha256");
  function* hashed() {
    for (const chunk of contents) {
      written.update(chunk);
      yield chunk;
    }
  }
  yield* writeFileStringAtomically({ filePath, contents: hashed() });
  const version = yield* fileVersion(filePath);
  const saved = NodeCrypto.createHash("sha256");
  yield* fileSystem
    .stream(filePath, { chunkSize: SLICE_BYTES })
    .pipe(Stream.runForEach((chunk) => Effect.sync(() => void saved.update(chunk))));
  if (saved.digest("hex") !== written.digest("hex")) {
    return yield* new ScanCacheVerifyError({ filePath });
  }
  return version;
});

/** Whether every entry decodes again from its saved form, with all its records. */
export const restoresFully = Effect.fnUntraced(function* (
  entries: Iterable<CachedFile>,
  formats: Formats,
) {
  const validators = makeStateValidators(formats);
  let slice: ScanCache = new Map();
  let rows = 0;
  const check = Effect.fnUntraced(function* () {
    yield* Effect.yieldNow;
    const saved = yield* decodeJsonObject([...makeScanCacheWriter()(slice, {})].join(""));
    const restored = decodeScanCache(saved, formats, validators);
    for (const [key, entry] of slice) {
      const copy = restored.get(key);
      if (
        copy?.records.length !== entry.records.length ||
        copy.tailRecords.length !== entry.tailRecords.length ||
        copy.malformedRecords.length !== entry.malformedRecords.length
      ) {
        return false;
      }
    }
    slice = new Map();
    rows = 0;
    return true;
  });
  for (const entry of entries) {
    slice.set(String(slice.size), entry);
    rows += entry.records.length + entry.tailRecords.length;
    if (rows >= SLICE_ROWS && !(yield* check())) return false;
  }
  return yield* check();
});

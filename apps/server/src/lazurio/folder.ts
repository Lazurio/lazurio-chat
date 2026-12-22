import * as CliError from "effect/cli/CliError";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

// Only the host selects these paths. Even an empty or incomplete pair is managed
// until startup validates it, so a bad value cannot enable ordinary project creation.
const root = process.env.T3CODE_LAZURIO_FOLDER;
const buddy = process.env.T3CODE_LAZURIO_BUDDY_FOLDER;
export const folders =
  root === undefined && buddy === undefined ? undefined : { root: root ?? "", buddy };

// Only the service gets the host variables. A stopped service leaves no live
// runtime record, but its data must still reject offline project mutations.
export const managedMarker = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "lazurio-managed");
export const requireUnmanaged = Effect.fn("Lazurio.requireUnmanaged")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (yield* fs.exists(managedMarker(path, stateDir))) {
    return yield* new CliError.UserError({
      cause: "Use the managed Lazurio Chat service for this data directory.",
    });
  }
});

type Files = FileSystem.FileSystem;

export const canonicalDirectory = (fs: Files, path: string) =>
  fs.realPath(path).pipe(
    Effect.flatMap((resolved) =>
      fs
        .stat(resolved)
        .pipe(
          Effect.map(
            (stat) => path === resolved && path.trim() === path && stat.type === "Directory",
          ),
        ),
    ),
    Effect.orElseSucceed(() => false),
  );

export const validFolders = Effect.fn("Lazurio.validFolders")(function* (
  fs: Files,
  path: Path.Path,
  input: NonNullable<typeof folders>,
) {
  if (!path.isAbsolute(input.root) || !(yield* canonicalDirectory(fs, input.root))) return false;
  if (input.buddy === undefined) return true;
  if (!path.isAbsolute(input.buddy) || !(yield* canonicalDirectory(fs, input.buddy))) return false;
  return [path.relative(input.root, input.buddy), path.relative(input.buddy, input.root)].every(
    (p) => p === ".." || p.startsWith(".." + path.sep),
  );
});

export const allowedWorkspace = (
  fs: Files,
  managedRoot: string | undefined,
  project:
    | { workspaceRoot: string; archivedAt?: string | null | undefined; deletedAt: string | null }
    | undefined,
  worktreePath: string | null,
) =>
  project &&
  project.archivedAt === null &&
  project.deletedAt === null &&
  managedRoot === project.workspaceRoot &&
  (worktreePath === null || worktreePath === project.workspaceRoot)
    ? canonicalDirectory(fs, project.workspaceRoot)
    : Effect.succeed(false);

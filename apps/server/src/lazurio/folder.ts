import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

// Only the host selects these paths. Even an empty or incomplete pair is managed
// until startup validates it, so a bad value cannot enable ordinary project creation.
const root = process.env.T3CODE_LAZURIO_FOLDER;
const buddy = process.env.T3CODE_LAZURIO_BUDDY_FOLDER;
export const folders =
  root === undefined && buddy === undefined ? undefined : { root: root ?? "", buddy };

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
  project: { workspaceRoot: string; archivedAt: unknown; deletedAt: unknown } | undefined,
  worktreePath: string | null,
) =>
  project &&
  project.archivedAt === null &&
  project.deletedAt === null &&
  folders?.root === project.workspaceRoot &&
  (worktreePath === null || worktreePath === project.workspaceRoot)
    ? canonicalDirectory(fs, project.workspaceRoot)
    : Effect.succeed(false);

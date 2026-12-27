import { ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import * as CliError from "effect/cli/CliError";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

// Only the host selects these paths. Even an empty or incomplete pair is managed
// until startup validates it, so a bad value cannot enable ordinary project creation.
const root = process.env.T3CODE_LAZURIO_FOLDER;
const buddy = process.env.T3CODE_LAZURIO_BUDDY_FOLDER;
const coordinator = process.env.T3CODE_LAZURIO_COORDINATOR_FOLDER;

interface ManagedFolders {
  readonly root: string;
  readonly buddy: string | undefined;
  /** Startup clears it when the Coordinator cannot start, before any request is served. */
  coordinator?: string | undefined;
}
export const folders: ManagedFolders | undefined =
  root === undefined && buddy === undefined
    ? undefined
    : { root: root ?? "", buddy, ...(coordinator === undefined ? {} : { coordinator }) };

/**
 * The one thread of the Coordinator's folder. The id outlives names and restarts, and stays
 * reserved while the folder is missing, so the conversation is still there once it returns.
 */
export const COORDINATOR_THREAD_ID = ThreadId.make("lazurio-coordinator");

/** The folders whose projects clients never list. */
export const isHiddenFolder = (managed: ManagedFolders | undefined, workspaceRoot: string) =>
  managed !== undefined &&
  (workspaceRoot === managed.buddy || workspaceRoot === managed.coordinator);

/**
 * The only folder a thread may work in: the Coordinator's thread in its own folder, every other
 * thread in the root. Nothing works in Buddy's folder.
 */
export const workFolder = (managed: ManagedFolders | undefined, threadId: ThreadId | undefined) =>
  threadId === COORDINATOR_THREAD_ID ? managed?.coordinator : managed?.root;

/** Says why `allowedWorkspace` refused, or gives the caller's own words for the root and Buddy. */
export const workspaceRefusal = (
  managed: ManagedFolders | undefined,
  threadId: ThreadId | undefined,
  workspaceRoot: string | undefined,
  otherwise: string,
) =>
  threadId === COORDINATOR_THREAD_ID
    ? "The Coordinator's thread works only in its own folder."
    : workspaceRoot !== undefined && workspaceRoot === managed?.coordinator
      ? "The Coordinator's folder holds only its own thread."
      : otherwise;

/**
 * Where a thread puts new work that names no project. The Coordinator's project holds one thread,
 * so what it starts belongs to the root project.
 */
export const newWorkProjectId = <E, R>(
  managed: ManagedFolders | undefined,
  thread: { readonly id: ThreadId; readonly projectId: ProjectId },
  findProjectId: (workspaceRoot: string) => Effect.Effect<Option.Option<ProjectId>, E, R>,
): Effect.Effect<ProjectId, E, R> =>
  managed !== undefined && thread.id === COORDINATOR_THREAD_ID
    ? findProjectId(managed.root).pipe(Effect.map(Option.getOrElse(() => thread.projectId)))
    : Effect.succeed(thread.projectId);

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
  return areApart(path, input.root, input.buddy);
});

const areApart = (path: Path.Path, a: string, b: string) =>
  [path.relative(a, b), path.relative(b, a)].every(
    (p) => p === ".." || p.startsWith(".." + path.sep),
  );

/** Why the Coordinator cannot use its folder. Unlike the other two, a bad one stops only itself. */
export const coordinatorFolderProblem = Effect.fn("Lazurio.coordinatorFolderProblem")(function* (
  fs: Files,
  path: Path.Path,
  managed: ManagedFolders,
  folder: string,
) {
  if (!path.isAbsolute(folder) || !(yield* canonicalDirectory(fs, folder)))
    return "The path is not an existing folder, or it is relative or leads through a link.";
  return [managed.root, managed.buddy].every(
    (other) => other === undefined || areApart(path, other, folder),
  )
    ? undefined
    : "The folder overlaps another managed folder.";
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

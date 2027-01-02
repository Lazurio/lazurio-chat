import { ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThreadLineage,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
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
  /** Startup clears it when it is the root itself, which then stays an ordinary Folder. */
  buddy: string | undefined;
  /** Set when Buddy cannot start: his conversation stays to be read and nothing works in his folder. */
  buddyStopped?: true;
  /** Startup clears it when the Coordinator cannot start, before any request is served. */
  coordinator?: string | undefined;
  /** Set with that, so the Coordinator's place stays its own and never becomes Buddy's. */
  coordinatorStopped?: true;
  /** Buddy's conversation, once startup has found or made it. */
  buddyThread?: ThreadId | undefined;
  /** The Environment's main Chat, once startup has it ready. */
  mainChat?: ServerConfig["lazurioMainChat"];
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

/**
 * The folder of the Environment's one main Chat: the Coordinator's in a Work Environment, Buddy's in
 * a Personal one. An Environment has one of them. With both named, Buddy's folder stays closed.
 */
export const mainFolder = (managed: ManagedFolders | undefined) =>
  isBuddyMain(managed) ? managed?.buddy : managed?.coordinator;

/** Whether the main Chat is Buddy's. */
export const isBuddyMain = (managed: ManagedFolders | undefined) =>
  managed?.buddy !== undefined &&
  managed.coordinator === undefined &&
  managed.coordinatorStopped === undefined;

/**
 * The main Chat's thread. Buddy's is the conversation the person already had, so its id is known
 * only once startup has found it.
 */
export const mainThreadId = (managed: ManagedFolders | undefined) =>
  managed === undefined
    ? undefined
    : isBuddyMain(managed)
      ? managed.buddyThread
      : COORDINATOR_THREAD_ID;

/** A thread, or the id of one that does not exist yet and so has no lineage. */
interface FolderThread {
  readonly id: ThreadId | undefined;
  readonly lineage?: Pick<OrchestrationV2AppThreadLineage, "parentThreadId" | "sideChat">;
}

/** The Coordinator's thread and the side chats about it. */
const isCoordinatorThread = ({ id, lineage }: FolderThread) =>
  id === COORDINATOR_THREAD_ID ||
  (lineage?.sideChat === true && lineage.parentThreadId === COORDINATOR_THREAD_ID);

export const permanentThread = (managed: ManagedFolders | undefined) =>
  `${isBuddyMain(managed) ? "Buddy" : "The Coordinator"}'s thread is permanent. It cannot be archived, deleted, moved, settled, snoozed, or unpinned.`;

/** Whether the thread is one that nothing may hide, close, or take away. */
export const isPermanentThread = (managed: ManagedFolders | undefined, id: ThreadId) =>
  managed !== undefined && id === mainThreadId(managed);

/** Buddy's questions are for his person. No agent, script or linked environment answers them. */
export const ONLY_PERSON_ANSWERS =
  "Only the person answers Buddy's questions, in T3 Code. Nothing was sent.";
export const onlyPersonAnswers = (managed: ManagedFolders | undefined, id: ThreadId) =>
  isBuddyMain(managed) && id === mainThreadId(managed);

/**
 * The folders whose projects agents and the CLI are never offered for work. Clients do get the
 * main Chat's project, because its thread opens like any other.
 */
export const isHiddenFolder = (managed: ManagedFolders | undefined, workspaceRoot: string) =>
  managed !== undefined &&
  (workspaceRoot === managed.buddy || workspaceRoot === managed.coordinator);

/** Whether even clients are not told of the folder's project: Buddy's where he is not the main Chat. */
export const isClosedFolder = (managed: ManagedFolders | undefined, workspaceRoot: string) =>
  managed !== undefined && workspaceRoot === managed.buddy && !isBuddyMain(managed);

/**
 * The only folder a thread may work in: the Coordinator's thread and its side chats in its own
 * folder, every thread of Buddy's project in his, and every other thread in the root. Buddy's
 * project keeps the threads that his scheduled tasks open, as in the earlier Chat.
 */
export const workFolder = (
  managed: ManagedFolders | undefined,
  thread: FolderThread,
  workspaceRoot: string | undefined,
) =>
  isBuddyMain(managed) && workspaceRoot === managed?.buddy
    ? managed?.buddyStopped
      ? undefined
      : managed?.buddy
    : isCoordinatorThread(thread)
      ? managed?.coordinator
      : managed?.root;

export const COORDINATOR_THREADS_ONLY =
  "The Coordinator's folder holds only its own thread and its side chats.";

/** Says why `allowedWorkspace` refused, or gives the caller's own words for the root and Buddy. */
export const workspaceRefusal = (
  managed: ManagedFolders | undefined,
  thread: FolderThread,
  workspaceRoot: string | undefined,
  otherwise: string,
) =>
  isCoordinatorThread(thread)
    ? "The Coordinator's thread works only in its own folder."
    : workspaceRoot !== undefined && workspaceRoot === managed?.coordinator
      ? COORDINATOR_THREADS_ONLY
      : otherwise;

/**
 * Why the main Chat's thread cannot take an event. It stays pinned, and it is only ever cleared:
 * nothing may hide it, close it, or take it away.
 */
export const permanentThreadRefusal = (
  managed: ManagedFolders | undefined,
  event: OrchestrationV2DomainEvent,
) => {
  if (!isPermanentThread(managed, event.threadId)) return undefined;
  switch (event.type) {
    case "thread.archived":
    case "thread.deleted":
    case "thread.settled":
    case "thread.snoozed":
    case "thread.unpinned":
      break;
    case "thread.auto-settle-set":
      if (event.payload.autoSettleDisabledAt != null) return undefined;
      break;
    case "thread.metadata-updated":
      // A move to another environment, and the snooze until a usage limit resets.
      if (
        (event.payload.handoff === undefined || event.payload.handoff.state === "failed") &&
        event.payload.snoozedUntil == null
      )
        return undefined;
      break;
    default:
      return undefined;
  }
  return permanentThread(managed);
};

/**
 * Where a thread puts new work that names no project. The Coordinator's project holds one thread
 * and its side chats, so what they start belongs to the root project.
 */
export const newWorkProjectId = <E, R>(
  managed: ManagedFolders | undefined,
  thread: FolderThread & { readonly projectId: ProjectId },
  findProjectId: (workspaceRoot: string) => Effect.Effect<Option.Option<ProjectId>, E, R>,
): Effect.Effect<ProjectId, E, R> =>
  managed !== undefined && isCoordinatorThread(thread)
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
  // Buddy's own folder stops only him: startMainChat says why and Chat starts without him.
  if (input.buddy === undefined || isBuddyMain(input)) return true;
  if (!path.isAbsolute(input.buddy) || !(yield* canonicalDirectory(fs, input.buddy))) return false;
  return areApart(path, input.root, input.buddy);
});

const areApart = (path: Path.Path, a: string, b: string) =>
  [path.relative(a, b), path.relative(b, a)].every(
    (p) => p === ".." || p.startsWith(".." + path.sep),
  );

/** Why the main Chat cannot use its folder. Unlike the root, a bad one stops only itself. */
export const mainFolderProblem = Effect.fn("Lazurio.mainFolderProblem")(function* (
  fs: Files,
  path: Path.Path,
  managed: ManagedFolders,
  folder: string,
) {
  if (!path.isAbsolute(folder) || !(yield* canonicalDirectory(fs, folder)))
    return "The path is not an existing folder, or it is relative or leads through a link.";
  return [managed.root, isBuddyMain(managed) ? undefined : managed.buddy].every(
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

import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import type { ServerSettings as ServerSettingsValues } from "@t3tools/contracts/settings";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { topOfPinnedRunOrderKey } from "@t3tools/shared/pinOrderKey";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { refusesBuddyOrigin } from "./buddyWindow.ts";
import { mainFolderProblem, folders, isBuddyMain, mainFolder, mainThreadId } from "./folder.ts";

/**
 * Keeps the project of the Environment's main Chat and its one pinned thread. Each step looks before
 * it writes, so a repeated start writes nothing. Without a usable folder the server starts without
 * it. Runs before the root's bootstrap, which archives the project of a stopped Coordinator.
 */
export const startMainChat = Effect.fn("Lazurio.startMainChat")(function* (
  fallbackModel: ModelSelection,
) {
  const managed = folders;
  const folder = mainFolder(managed);
  if (managed === undefined || folder === undefined) return;
  if (isBuddyMain(managed) && refusesBuddyOrigin())
    yield* Effect.logWarning(
      "Started without Buddy's window: its address is not a bare HTTPS origin",
    );
  yield* ensureThread(managed, folder, fallbackModel).pipe(
    Effect.flatMap(({ threadId, createdOn }) =>
      followDefaultModel(managed, fallbackModel, threadId, createdOn),
    ),
    Effect.catchCause((cause) => {
      // Buddy's project stays as it is, so his conversation can be read and comes back with the folder.
      const name = isBuddyMain(managed) ? "Buddy" : "the Coordinator";
      if (!isBuddyMain(managed)) {
        managed.coordinator = undefined;
        managed.coordinatorStopped = true;
      } else if (folder === managed.root) managed.buddy = undefined;
      else managed.buddyStopped = true;
      return Effect.logWarning(`Started without ${name}`, { folder, cause });
    }),
  );
});

type ManagedFolders = NonNullable<typeof folders>;

/** The settings that a new thread in the root project starts with. */
const newThreadSettings = Effect.fn("Lazurio.newThreadSettings")(function* (
  managed: ManagedFolders,
  settings: ServerSettingsValues,
) {
  const projects = yield* ProjectService.ProjectService;
  const root = Option.getOrNull(yield* projects.getByWorkspaceRoot(managed.root));
  return resolveProjectSettings(settings, root?.id ?? null, root).settings;
});

/**
 * Buddy's conversation in `projectId`: its oldest root thread, by the rule the earlier Chat used. An
 * Environment raised from it goes on in the same thread, so its tasks, links and Control Plane hold.
 */
const findBuddyThread = Effect.fn("Lazurio.findBuddyThread")(function* (projectId: ProjectId) {
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const snapshots = yield* Effect.all([
    threads.getShellSnapshot({ location: "active", projectId }),
    threads.getShellSnapshot({ location: "archive", projectId }),
  ]);
  return snapshots
    .flatMap((snapshot) => [...snapshot.threads, ...snapshot.archivedThreads])
    .filter(
      (thread) =>
        thread.projectId === projectId &&
        thread.lineage.parentThreadId === null &&
        thread.delegatedFrom === undefined,
    )
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt),
    )[0]?.id;
});

/**
 * Until its first run the main Chat's thread follows the model that a new thread starts on, unless
 * somebody picked another. The host sets that default only after the first start, by the AI that is
 * signed in, and may change it later.
 */
const followDefaultModel = Effect.fn("Lazurio.followDefaultModel")(function* (
  managed: ManagedFolders,
  fallbackModel: ModelSelection,
  threadId: ThreadId,
  /** The default that this start created the thread on. */
  createdOn: ModelSelection | undefined,
) {
  const random = yield* SecureRandom.SecureRandom;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const service = yield* ServerSettings.ServerSettingsService;
  const changes = yield* service.subscribeChanges;
  let followed = createdOn;
  const follow = Effect.gen(function* () {
    const settings = yield* newThreadSettings(managed, yield* service.getSettings);
    const modelSelection = settings.defaultModelSelection ?? fallbackModel;
    if (followed !== undefined && !modelSelectionsEqual(followed, modelSelection)) {
      yield* orchestrator.changeModelBeforeFirstRun({
        commandId: CommandId.make(yield* random.uuidV4()),
        threadId,
        from: followed,
        to: modelSelection,
      });
    }
    followed = modelSelection;
  }).pipe(
    // Such as a default of a provider that has no adapter here. The next one may work.
    Effect.catchCause((cause) => Effect.logWarning("Left the main Chat on its model", { cause })),
  );
  // Once now, for a change since the thread was created and before the subscription.
  yield* follow;
  yield* changes.pipe(
    Stream.runForEach(() => follow),
    Effect.forkScoped,
  );
});

/** Answers with the thread, and the model it created it on unless the thread was there. */
const ensureThread = Effect.fn("Lazurio.ensureMainThread")(function* (
  managed: ManagedFolders,
  folder: string,
  fallbackModel: ModelSelection,
) {
  const random = yield* SecureRandom.SecureRandom;
  const commandId = random.uuidV4().pipe(Effect.map((id) => CommandId.make(id)));
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const isBuddy = isBuddyMain(managed);
  if (isBuddy && folder !== managed.root) {
    // Before the folder is checked: the thread is his, and stays, also while the folder is missing.
    const home = Option.getOrUndefined(
      yield* (yield* ProjectStore.ProjectStoreV2).findActiveByWorkspaceRoot(folder),
    );
    managed.buddyThread = home && (yield* findBuddyThread(home.projectId));
  }
  const problem = yield* mainFolderProblem(
    yield* FileSystem.FileSystem,
    yield* Path.Path,
    managed,
    folder,
  );
  if (problem !== undefined) return yield* Effect.fail(problem);
  const existingId = mainThreadId(managed);
  let thread = existingId === undefined ? null : yield* threads.findThread(existingId);
  if (thread !== null) {
    // Checked before the bootstrap, so a thread that cannot be used leaves no project behind.
    if (thread.deletedAt !== null)
      return yield* Effect.fail("The Coordinator's thread is deleted.");
    const home = Option.getOrUndefined(yield* projects.getById(thread.projectId));
    if (home?.workspaceRoot !== folder)
      return yield* Effect.fail("The Coordinator's thread belongs to another folder.");
  }

  const { project } = yield* projects.bootstrap({
    commandId: yield* commandId,
    projectId: ProjectId.make(yield* random.uuidV4()),
    workspaceRoot: folder,
    title: isBuddy ? "Buddy" : "Coordinator",
  });
  const threadId = existingId ?? ThreadId.make(`lazurio-buddy:${project.id}`);
  if (isBuddy) managed.buddyThread = threadId;
  let createdOn: ModelSelection | undefined;
  if (thread === null) {
    const service = yield* ServerSettings.ServerSettingsService;
    const settings = yield* newThreadSettings(managed, yield* service.getSettings);
    createdOn = settings.defaultModelSelection ?? fallbackModel;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: yield* commandId,
      threadId,
      projectId: project.id,
      title: isBuddy ? "Buddy" : "Chat Coordinator",
      titleRenamed: true,
      modelSelection: createdOn,
      // Buddy works with the full rights of his person's Environment (root decision 0210).
      runtimeMode: isBuddy ? "full-access" : settings.defaultRuntimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: null,
      worktreePath: null,
      createdBy: "system",
      creationSource: "server",
    });
    thread = yield* threads.getThread(threadId);
  }
  if (thread.archivedAt !== null) {
    yield* orchestrator.dispatch({
      type: "thread.unarchive",
      commandId: yield* commandId,
      threadId,
    });
  }
  if (thread.settledOverride === "settled") {
    yield* orchestrator.dispatch({
      type: "thread.unsettle",
      commandId: yield* commandId,
      threadId,
      reason: "user",
    });
  }
  if (thread.snoozedUntil != null) {
    yield* orchestrator.dispatch({
      type: "thread.unsnooze",
      commandId: yield* commandId,
      threadId,
      reason: "user",
    });
  }
  if (thread.autoSettleDisabledAt == null) {
    yield* orchestrator.dispatch({
      type: "thread.auto-settle.set",
      commandId: yield* commandId,
      threadId,
      enabled: false,
    });
  }
  if (thread.pinnedAt == null) {
    // Above the pins already there: without a key a client sorts it below them.
    const orderKey = topOfPinnedRunOrderKey(
      (yield* threads.listActiveShellIndex()).flatMap((entry) =>
        entry.pinnedAt == null ? [] : [entry.pinOrderKey],
      ),
    );
    yield* orchestrator.dispatch({
      type: "thread.pin",
      commandId: yield* commandId,
      threadId,
      ...(orderKey === null ? {} : { orderKey }),
    });
  }
  managed.mainChat = { threadId, projectId: project.id, ...(isBuddy ? { buddy: true } : {}) };
  return { threadId, createdOn };
});

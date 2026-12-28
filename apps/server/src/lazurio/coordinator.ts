import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import type { ServerSettings as ServerSettingsValues } from "@t3tools/contracts/settings";
import { topOfPinnedRunOrderKey } from "@t3tools/shared/pinOrderKey";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { COORDINATOR_THREAD_ID, coordinatorFolderProblem, folders } from "./folder.ts";

/**
 * Keeps the Coordinator's project and its one thread, pinned. Each step looks before it writes, so
 * a start that stopped halfway is finished by the next one and a repeated start writes nothing.
 * Without a usable folder the server starts without a Coordinator. Run it before the root's
 * bootstrap, which archives the project of a Coordinator that did not start.
 */
export const startCoordinator = Effect.fn("Lazurio.startCoordinator")(function* (
  fallbackModel: ModelSelection,
) {
  const managed = folders;
  const folder = managed?.coordinator;
  if (managed === undefined || folder === undefined) return;
  yield* ensureThread(managed, folder, fallbackModel).pipe(
    Effect.andThen(followDefaultModel(managed, fallbackModel)),
    Effect.catchCause((cause) => {
      managed.coordinator = undefined;
      return Effect.logWarning("Started without the Coordinator", { folder, cause });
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
 * Until its first run the Coordinator's thread follows the model that a new thread starts on, unless
 * somebody picked another. The host sets that default only after the first start, by the AI that is
 * signed in, and may change it later.
 */
const followDefaultModel = Effect.fn("Lazurio.followDefaultModel")(function* (
  managed: ManagedFolders,
  fallbackModel: ModelSelection,
) {
  const random = yield* SecureRandom.SecureRandom;
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const service = yield* ServerSettings.ServerSettingsService;
  const changes = yield* service.subscribeChanges;
  const defaultModel = (settings: ServerSettingsValues) =>
    newThreadSettings(managed, settings).pipe(
      Effect.map(({ defaultModelSelection }) => defaultModelSelection ?? fallbackModel),
    );
  let followed = yield* service.getSettings.pipe(
    Effect.flatMap(defaultModel),
    Effect.orElseSucceed(() => fallbackModel),
  );
  /** Says whether the thread is still to be followed. */
  const follow = Effect.fn("Lazurio.followDefaultModel.change")(
    function* (settings: ServerSettingsValues) {
      if ((yield* threads.getRunCount(COORDINATOR_THREAD_ID)) > 0) return false;
      const modelSelection = yield* defaultModel(settings);
      const thread = yield* threads.getThread(COORDINATOR_THREAD_ID);
      if (
        !Equal.equals(modelSelection, followed) &&
        Equal.equals(thread.modelSelection, followed)
      ) {
        yield* orchestrator.dispatch({
          type: "thread.model-selection.set",
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId: COORDINATOR_THREAD_ID,
          modelSelection,
        });
      }
      followed = modelSelection;
      return true;
    },
    // Such as a default of a provider that has no adapter here. The next one may work.
    Effect.catchCause((cause) =>
      Effect.logWarning("Left the Coordinator on its model", { cause }).pipe(Effect.as(true)),
    ),
  );
  yield* changes.pipe(Stream.runForEachWhile(follow), Effect.forkScoped);
});

const ensureThread = Effect.fn("Lazurio.ensureCoordinatorThread")(function* (
  managed: ManagedFolders,
  folder: string,
  fallbackModel: ModelSelection,
) {
  const random = yield* SecureRandom.SecureRandom;
  const commandId = random.uuidV4().pipe(Effect.map((id) => CommandId.make(id)));
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const problem = yield* coordinatorFolderProblem(
    yield* FileSystem.FileSystem,
    yield* Path.Path,
    managed,
    folder,
  );
  if (problem !== undefined) return yield* Effect.fail(problem);
  let thread = yield* threads.findThread(COORDINATOR_THREAD_ID);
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
    title: "Coordinator",
  });
  if (thread === null) {
    const service = yield* ServerSettings.ServerSettingsService;
    const settings = yield* newThreadSettings(managed, yield* service.getSettings);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: yield* commandId,
      threadId: COORDINATOR_THREAD_ID,
      projectId: project.id,
      title: "Chat Coordinator",
      titleRenamed: true,
      modelSelection: settings.defaultModelSelection ?? fallbackModel,
      runtimeMode: settings.defaultRuntimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: null,
      worktreePath: null,
      createdBy: "system",
      creationSource: "server",
    });
    thread = yield* threads.getThread(COORDINATOR_THREAD_ID);
  }
  if (thread.archivedAt !== null) {
    yield* orchestrator.dispatch({
      type: "thread.unarchive",
      commandId: yield* commandId,
      threadId: COORDINATOR_THREAD_ID,
    });
  }
  if (thread.autoSettleDisabledAt == null) {
    yield* orchestrator.dispatch({
      type: "thread.auto-settle.set",
      commandId: yield* commandId,
      threadId: COORDINATOR_THREAD_ID,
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
      threadId: COORDINATOR_THREAD_ID,
      ...(orderKey === null ? {} : { orderKey }),
    });
  }
  managed.mainChat = { threadId: COORDINATOR_THREAD_ID, projectId: project.id };
});

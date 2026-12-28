import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import { topOfPinnedRunOrderKey } from "@t3tools/shared/pinOrderKey";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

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
    Effect.catchCause((cause) => {
      managed.coordinator = undefined;
      return Effect.logWarning("Started without the Coordinator", { folder, cause });
    }),
  );
});

const ensureThread = Effect.fn("Lazurio.ensureCoordinatorThread")(function* (
  managed: NonNullable<typeof folders>,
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
    // The same defaults as a new thread in the root project.
    const root = Option.getOrNull(yield* projects.getByWorkspaceRoot(managed.root));
    const { settings } = resolveProjectSettings(
      yield* (yield* ServerSettings.ServerSettingsService).getSettings,
      root?.id ?? null,
      root,
    );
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

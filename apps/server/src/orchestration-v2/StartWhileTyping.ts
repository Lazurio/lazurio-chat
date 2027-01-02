import {
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
  type OrchestrationV2AppThread,
  type OrchestrationV2StartWhileTypingInput,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { allowedWorkspace, folders, workFolder } from "../lazurio/folder.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";

/** Room for the agent and its servers, and for whatever else the machine does meanwhile. */
const MIN_FREE_MEMORY_BYTES = 2 * 1024 ** 3;

/**
 * Decides whether an agent starts while a person types. It only ever starts one that their message
 * would start anyway, so it may say no for any reason, and it never fails.
 */
export class StartWhileTyping extends Context.Service<
  StartWhileTyping,
  {
    readonly typing: (
      input: OrchestrationV2StartWhileTypingInput & {
        /** The client session of the person who types. */
        readonly owner: string;
      },
    ) => Effect.Effect<void>;
  }
>()("t3/orchestration-v2/StartWhileTyping") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const hostResources = yield* HostResources.HostResources;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;

  const hasRoom = Effect.gen(function* () {
    const pressure = yield* hostResources.readPressure;
    if (pressure.memory !== "none" || pressure.cpu !== "none") return false;
    return (yield* hostResources.read).availableMemoryBytes >= MIN_FREE_MEMORY_BYTES;
  });

  /** The thread that the send would create, as far as its agent can tell. */
  const draftThread = Effect.fnUntraced(function* (
    { modelSelection, threadId }: OrchestrationV2StartWhileTypingInput,
    draft: NonNullable<OrchestrationV2StartWhileTypingInput["newThread"]>,
  ) {
    const now = yield* DateTime.now;
    return {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId: draft.projectId,
      title: "New thread",
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      runtimeMode: draft.runtimeMode,
      interactionMode: draft.interactionMode,
      branch: null,
      worktreePath: draft.worktreePath,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    } satisfies OrchestrationV2AppThread;
  });

  /** The stored thread with what its next turn would resume, unless something runs in it. */
  const storedThread = Effect.fnUntraced(function* ({
    modelSelection,
    threadId,
  }: OrchestrationV2StartWhileTypingInput) {
    const thread = yield* projections.getThread(threadId);
    const { providerThreads, runs } = yield* projections.getThreadRecords(
      threadId,
      ["runs", "providerThreads"],
      {
        runStatuses: ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
        providerThreadIds:
          thread.activeProviderThreadId === null ? [] : [thread.activeProviderThreadId],
      },
    );
    if (
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.lineage.relationshipToParent === "subagent" ||
      runs.length > 0
    ) {
      return undefined;
    }
    if (thread.activeProviderThreadId === null) return { appThread: thread };
    const providerThread = providerThreads.find(({ id }) => id === thread.activeProviderThreadId);
    if (
      providerThread?.nativeThreadRef?.nativeId == null ||
      providerThread.status === "error" ||
      // Another provider gets the conversation in its first message.
      providerThread.providerInstanceId !== modelSelection.instanceId
    ) {
      return undefined;
    }
    return { appThread: thread, providerThread };
  });

  const typing = Effect.fn("StartWhileTyping.typing")(
    function* (
      input: OrchestrationV2StartWhileTypingInput & {
        readonly owner: string;
      },
    ) {
      const { modelSelection, newThread, owner } = input;
      if (!(yield* serverSettings.getSettings).lazurioStartWhileTyping) return;
      const instance = yield* instances.getInstance(modelSelection.instanceId);
      if (instance?.enabled !== true || instance.orchestrationAdapter.preparesTurns !== true) {
        return;
      }
      const target =
        newThread === undefined
          ? yield* storedThread(input)
          : { appThread: yield* draftThread(input, newThread) };
      if (target === undefined) return;
      const { appThread } = target;
      const project = yield* projects.get(appThread.projectId);
      if (Option.isNone(project) || project.value.deletedAt !== null) return;
      if (
        folders &&
        !(yield* allowedWorkspace(
          fileSystem,
          workFolder(folders, appThread),
          project.value,
          appThread.worktreePath,
        ))
      ) {
        return;
      }
      const policy = yield* runtimePolicy.resolve({ thread: appThread, modelSelection });
      // A send can still create the folder. That is not for a message that may never come.
      if (policy.cwd === null || !(yield* fileSystem.exists(policy.cwd)) || !(yield* hasRoom)) {
        return;
      }
      yield* sessions.prepare({
        ...target,
        owner,
        modelSelection,
        runtimePolicy: policy,
      });
    },
    Effect.catchCause((cause) => Effect.logDebug("orchestration-v2.start-while-typing", { cause })),
  );

  return StartWhileTyping.of({ typing });
});

export const layer = Layer.effect(StartWhileTyping, make);

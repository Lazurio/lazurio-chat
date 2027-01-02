import * as Hosting from "./folder.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it, vi } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import { readBuddySignal } from "./buddySignal.ts";
import { BuddyTaskFailures } from "./buddyTaskFailures.ts";
import { ControlPlane, layer as layerControlPlane } from "./controlPlane.ts";
import { startMainChat } from "./coordinator.ts";

const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-test" };
const provider: ServerProvider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-06-17T00:00:00.000Z",
  models: [
    { slug: modelSelection.model, name: modelSelection.model, isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
};

/** A Personal Environment's server: the Folder and Buddy's folder, and no Coordinator. */
const personalServer = Effect.fn("test.personalServer")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lazurio-" });
  const buddy = yield* fs.makeTempDirectoryScoped({ prefix: "t3-buddy-" });
  const folders = yield* Effect.acquireRelease(
    Effect.sync(() => vi.spyOn(Hosting, "folders", "get").mockReturnValue(undefined)),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
  const services = yield* Layer.build(
    McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: "t3-buddy-",
      name: "buddy",
      adapterRegistry: ProviderAdapterRegistry.layerSingle(
        McpToolkitSupport.makeScriptedProviderAdapter({
          instanceId,
          driver,
          model: modelSelection.model,
          cwd: buddy,
          capabilities: ClaudeProviderCapabilities,
          turns,
        }),
      ),
      providerRegistry: ProviderRegistryMock.layer([provider]),
      settings: { defaultModelSelection: modelSelection },
    }),
  );
  let commands = 0;
  const commandId = () => CommandId.make(`command:${++commands}`);
  const createThread = Effect.fn("test.createThread")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
  ) {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: commandId(),
      threadId,
      projectId,
      title: threadId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
  });
  /** What the earlier Chat left: his project with `threads`, oldest first. */
  const earlier = Effect.fn("test.earlier")(function* (
    threads: ReadonlyArray<ThreadId>,
    workspaceRoot = buddy,
  ) {
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects.create({
      commandId: commandId(),
      projectId: ProjectId.make("project:buddy"),
      workspaceRoot,
      title: "Buddy",
    });
    for (const thread of threads) {
      yield* createThread(thread, project.id);
      yield* TestClock.adjust("1 minute");
    }
    return project.id;
  });
  /** Starts as startup does. Each start reads the folders anew, as a new process would. */
  const start = Effect.fn("test.start")(function* (buddyFolder = buddy) {
    folders.mockReturnValue({ root, buddy: buddyFolder });
    yield* startMainChat(modelSelection);
    const projects = yield* ProjectService.ProjectService;
    return yield* projects.bootstrap({
      commandId: commandId(),
      projectId: ProjectId.make("project:root"),
      workspaceRoot: root,
      title: "Lazurio",
    });
  });
  const send = Effect.fn("test.send")(function* (threadId: ThreadId) {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: commandId(),
      threadId,
      messageId: MessageId.make(`message:${commands}`),
      text: "Start work",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* Effect.flatMap(EffectWorker.OrchestrationEffectWorkerV2, (worker) => worker.drain());
  });
  return { root, buddy, services, turns, commandId, createThread, earlier, start, send };
});

const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.exit(effect).pipe(
    Effect.map((exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "accepted")),
  );

it.effect("goes on in the conversation that Buddy had in the earlier Chat", () =>
  Effect.gen(function* () {
    const server = yield* personalServer();
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const projects = yield* ProjectService.ProjectService;
      const first = ThreadId.make("first");
      const later = ThreadId.make("later");
      const projectId = yield* server.earlier([first, later]);
      // The earlier Chat let time settle it, or somebody put it away.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: server.commandId(),
        threadId: first,
      });

      yield* server.start();
      assert.deepEqual(Hosting.folders?.mainChat, { threadId: first, projectId, buddy: true });
      const thread = yield* projections.getThread(first);
      assert.isNull(thread.archivedAt);
      assert.isNotNull(thread.pinnedAt ?? null);
      assert.isNotNull(thread.autoSettleDisabledAt ?? null);
      assert.equal(thread.title, "first");
      assert.isNull(Option.getOrThrow(yield* projects.getById(projectId)).archivedAt ?? null);

      yield* server.send(first);
      assert.deepEqual(
        server.turns.map(({ turn }) => turn.threadId),
        [first],
      );

      // A repeated start finds the same conversation and makes nothing.
      const before = yield* projections.countThreads();
      yield* server.start();
      assert.equal(Hosting.folders?.mainChat?.threadId, first);
      assert.equal(yield* projections.countThreads(), before);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("makes Buddy's conversation where he had none, with full rights", () =>
  Effect.gen(function* () {
    const server = yield* personalServer();
    yield* Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* server.start();
      const mainChat = Hosting.folders?.mainChat;
      assert.equal(mainChat?.threadId, `lazurio-buddy:${mainChat?.projectId}`);
      const thread = yield* projections.getThread(mainChat!.threadId);
      assert.equal(thread.title, "Buddy");
      assert.equal(thread.runtimeMode, "full-access");
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps Buddy's conversation permanent, also while his folder is missing", () =>
  Effect.gen(function* () {
    const server = yield* personalServer();
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projects = yield* ProjectService.ProjectService;
      const first = ThreadId.make("first");
      const projectId = yield* server.earlier([first]);
      const archive = () =>
        orchestrator.dispatch({
          type: "thread.archive",
          commandId: server.commandId(),
          threadId: first,
        });
      yield* server.start();
      assert.include(yield* refusal(archive()), "Buddy's thread is permanent.");
      // A scheduled task opens a thread of its own in his project, and that one is no main Chat.
      const second = ThreadId.make("second");
      yield* server.createThread(second, projectId);
      yield* server.send(second);
      assert.equal(server.turns.at(-1)?.turn.threadId, second);
      assert.equal(Hosting.folders?.mainChat?.threadId, first);

      yield* fs.rename(server.buddy, `${server.buddy}-away`);
      yield* server.start();
      assert.isUndefined(Hosting.folders?.mainChat);
      assert.include(yield* refusal(server.send(first)), "managed Folder");
      assert.include(yield* refusal(archive()), "Buddy's thread is permanent.");
      assert.isNull(Option.getOrThrow(yield* projects.getById(projectId)).archivedAt ?? null);

      yield* fs.rename(`${server.buddy}-away`, server.buddy);
      yield* server.start();
      const back: typeof Hosting.folders = Hosting.folders;
      assert.equal(back?.mainChat?.threadId, first);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("stops every thread and task of a Buddy whose folder lies in the root", () =>
  Effect.gen(function* () {
    const server = yield* personalServer();
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const nested = `${server.root}/Buddy`;
      yield* fs.makeDirectory(nested);
      const first = ThreadId.make("first");
      const later = ThreadId.make("later");
      const projectId = yield* server.earlier([first, later], nested);

      const { project } = yield* server.start(nested);
      assert.equal(project.workspaceRoot, server.root);
      assert.isUndefined(Hosting.folders?.mainChat);
      const only = "managed Folder";
      assert.include(yield* refusal(server.send(first)), only);
      assert.include(yield* refusal(server.send(later)), only);
      // What a scheduled task does: a thread of its own in the project.
      const launch = (id: ProjectId) =>
        launches.launch({
          commandId: server.commandId(),
          projectId: id,
          title: "Report",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "web",
        });
      assert.include(yield* refusal(launch(projectId)), only);
      assert.lengthOf(server.turns, 0);
      yield* launch(project.id);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts Chat as an ordinary Folder when Buddy's folder is the root itself", () =>
  Effect.gen(function* () {
    const server = yield* personalServer();
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projects = yield* ProjectService.ProjectService;
      const { project } = yield* server.start(server.root);
      assert.equal(project.title, "Lazurio");
      assert.isUndefined(Hosting.folders?.mainChat);
      assert.deepEqual(
        (yield* projects.snapshot).projects.map(({ id }) => id),
        [project.id],
      );
      // Its oldest thread is nobody's permanent conversation, and it works.
      const ordinary = ThreadId.make("ordinary");
      yield* server.createThread(ordinary, project.id);
      yield* server.start(server.root);
      yield* server.send(ordinary);
      assert.equal(server.turns.at(-1)?.turn.threadId, ordinary);
      const other = ThreadId.make("other");
      yield* server.createThread(other, project.id);
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: server.commandId(),
        threadId: other,
      });
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("shows by Buddy's sign that his form waits, until he marks it done", () =>
  Effect.gen(function* () {
    const server = yield* personalServer();
    yield* Effect.gen(function* () {
      const first = ThreadId.make("first");
      yield* server.earlier([first]);
      yield* server.start();
      const controlPlane = yield* ControlPlane;
      const read = readBuddySignal(first).pipe(
        Effect.provideService(BuddyTaskFailures, { failedAt: () => Effect.succeed([]) }),
      );
      assert.deepInclude(yield* read, { version: 1, state: "quiet", threadId: first });

      const item = {
        id: "day",
        kind: "choice",
        title: "Which day?",
        options: [
          { id: "mo", label: "Monday", sentence: "On Monday." },
          { id: "tu", label: "Tuesday", sentence: "On Tuesday." },
        ],
      } as const;
      const published = yield* controlPlane.publishForm({
        threadId: first,
        form: {
          schema: 1,
          title: "Morning",
          revision: "r1",
          sections: [{ id: "waits", title: "Waits for you", items: [item] }],
        },
      });
      assert.deepInclude(yield* read, {
        state: "waiting",
        since: published.publishedAt,
        request: { kind: "user_input" },
      });
      yield* controlPlane.updateForm({
        threadId: first,
        baseRevision: published.revision,
        changes: { items: [{ ...item, state: "done" }] },
      });
      assert.deepInclude(yield* read, { state: "quiet" });
    }).pipe(
      Effect.provide(
        layerControlPlane.pipe(Layer.provideMerge(Layer.succeedContext(server.services))),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

import * as Hosting from "./folder.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it, vi } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderTurnId,
  type ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ProviderAdapterEvent } from "@t3tools/provider-core/server/ProviderAdapter";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as GitManager from "../git/GitManager.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as ProjectHandlers from "../mcp/toolkits/project/handlers.ts";
import { ProjectToolkit } from "../mcp/toolkits/project/tools.ts";
import { ClaudeProviderCapabilities } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PendingSettleScripts from "../orchestration-v2/PendingSettleScripts.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSettlementService from "../orchestration-v2/ThreadSettlementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as PullRequestFilesViewed from "../persistence/PullRequestFilesViewed.ts";
import * as PullRequestProviderRegistry from "../pullRequest/PullRequestProviderRegistry.ts";
import * as PullRequestReadCache from "../pullRequest/PullRequestReadCache.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProvisioningService from "../vcs/VcsProvisioningService.ts";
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
const layerSettlement = Layer.mergeAll(GitManager.layer, PendingSettleScripts.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(
    PullRequestService.layer.pipe(
      Layer.provide(PullRequestProviderRegistry.layer),
      Layer.provide(PullRequestFilesViewed.layer),
      Layer.provide(PullRequestReadCache.layer),
      Layer.provide(SourceControlRateLimit.layer),
      Layer.provide(FetchHttpClient.layer),
    ),
  ),
);
const environmentId = EnvironmentId.make("environment:coordinator");
const id = Hosting.COORDINATOR_THREAD_ID;

/**
 * The server's own services with its three managed folders, started as startup starts them.
 * `whileCreating` commits once the Coordinator's thread has its settings, before it is created.
 */
const startedServer = Effect.fn("test.startedServer")(function* (
  whileCreating?: Effect.Effect<unknown, never, ServerSettings.ServerSettingsService>,
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lazurio-" });
  const buddy = yield* fs.makeTempDirectoryScoped({ prefix: "t3-buddy-" });
  const coordinator = yield* fs.makeTempDirectoryScoped({ prefix: "t3-coordinator-" });
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(Hosting, "folders", "get").mockReturnValue({ root, buddy, coordinator }),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
  const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId,
    driver,
    model: modelSelection.model,
    cwd: coordinator,
    capabilities: ClaudeProviderCapabilities,
    turns,
  });
  const scope: McpInvocationScope = {
    environmentId,
    requestNamespace: "provider-session:coordinator",
    thread: {
      threadId: id,
      providerSessionId: "provider-session:coordinator",
      providerInstanceId: instanceId,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };
  const layerProviders = ProviderRegistryMock.layer([provider]);
  const services = yield* Layer.build(
    Layer.mergeAll(
      OrchestratorMcpService.layer,
      McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer),
      VcsProvisioningService.layer,
    ).pipe(
      Layer.provideMerge(DocumentText.layer),
      Layer.provideMerge(Layer.succeed(McpInvocationContext.McpInvocationContext, scope)),
      Layer.provideMerge(
        McpToolkitSupport.makeMcpTestBaseLayer({
          prefix: "t3-coordinator-",
          name: "coordinator",
          adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
          providerRegistry: layerProviders,
          settings: { defaultModelSelection: modelSelection },
        }),
      ),
    ),
  );
  return yield* Effect.gen(function* () {
    const projects = yield* ProjectService.ProjectService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    if (whileCreating !== undefined) {
      const dispatch = orchestrator.dispatch;
      vi.spyOn(orchestrator, "dispatch").mockImplementationOnce((command) => {
        assert.equal(command.type, "thread.create");
        return whileCreating.pipe(Effect.provide(services), Effect.andThen(dispatch(command)));
      });
    }
    yield* startMainChat(modelSelection);
    const { project } = yield* projects.bootstrap({
      commandId: CommandId.make("root"),
      projectId: ProjectId.make("project:root"),
      workspaceRoot: root,
      title: "Lazurio",
    });
    const { thread } = yield* orchestrator.getThreadProjection(id);
    let commands = 0;
    const commandId = () => CommandId.make(`command:${++commands}`);
    const createThread = (threadId: ThreadId, projectId: ProjectId) =>
      orchestrator.dispatch({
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
    const send = (threadId: ThreadId, freshContext = false) =>
      orchestrator
        .dispatch({
          type: "message.dispatch",
          commandId: commandId(),
          threadId,
          messageId: MessageId.make(`message:${commands}`),
          text: "Start work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          ...(freshContext ? { freshContext } : {}),
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(
          Effect.andThen(
            Effect.flatMap(EffectWorker.OrchestrationEffectWorkerV2, (w) => w.drain()),
          ),
        );
    return {
      buddy,
      coordinator,
      services,
      scope,
      turns,
      rootProject: project.id,
      coordinatorProject: thread.projectId,
      commandId,
      createThread,
      send,
    };
  }).pipe(Effect.provide(services));
});

/** Ends a started turn as its provider would and answers the finished run. */
const finishTurn = Effect.fn("test.finishTurn")(function* (
  { turn, events }: McpToolkitSupport.ScriptedStartedTurn,
  failure: Extract<ProviderAdapterEvent, { type: "turn.terminal" }>["failure"] = null,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const afterSequence = yield* eventSink.latestSequence();
  yield* Queue.offer(events, {
    type: "turn.terminal",
    driver,
    providerThreadId: turn.providerThread.id,
    providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
    runOrdinal: turn.runOrdinal,
    ...(failure === null
      ? { status: "completed", failure }
      : { status: "failed", failure, failureItemOrdinal: 2 }),
    threadDisposition: "reusable",
  });
  yield* eventSink.stream({ afterSequence }).pipe(
    Stream.filter(
      ({ event }) => event.type === "run.updated" && event.payload.completedAt !== null,
    ),
    Stream.take(1),
    Stream.runDrain,
  );
  yield* Effect.flatMap(EffectWorker.OrchestrationEffectWorkerV2, (worker) => worker.drain());
  return (yield* orchestrator.getThreadProjection(turn.threadId)).runs.at(-1)!;
});

const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.exit(effect).pipe(
    Effect.map((exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "accepted")),
  );

it.effect("works in the Coordinator's folder only through its one thread", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { commandId, createThread, coordinatorProject, rootProject, send, turns } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      yield* send(id);
      assert.deepEqual(
        turns.map(({ turn }) => turn.threadId),
        [id],
      );

      const second = ThreadId.make("second");
      const only = "The Coordinator's folder holds only its own thread and its side chats.";
      assert.include(yield* refusal(createThread(second, coordinatorProject)), only);
      const launch = (threadId: ThreadId | undefined, projectId: ProjectId) =>
        launches.launch({
          commandId: commandId(),
          ...(threadId === undefined ? {} : { threadId }),
          projectId,
          title: "Second",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "web",
        });
      assert.include(yield* refusal(launch(second, coordinatorProject)), only);
      assert.include(yield* refusal(launch(undefined, coordinatorProject)), only);
      const run = yield* finishTurn(turns[0]!);
      assert.include(
        yield* refusal(
          orchestrator.dispatch({
            type: "thread.fork",
            commandId: commandId(),
            sourceThreadId: id,
            targetThreadId: second,
            sourcePoint: { type: "run", runId: run.id },
            createdBy: "user",
            creationSource: "web",
          }),
        ),
        only,
      );
      assert.isNull(yield* projections.findThread(second));

      // The rest of the server works as before.
      yield* createThread(second, rootProject);
      yield* send(second);
      assert.equal(turns.at(-1)?.turn.threadId, second);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("opens side chats of the Coordinator's thread in the same folder", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { commandId, coordinatorProject, rootProject, scope, send, turns } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const fork = (sourceThreadId: ThreadId, targetThreadId: ThreadId, sideChat: boolean) =>
        orchestrator.dispatch({
          type: "thread.fork",
          commandId: commandId(),
          sourceThreadId,
          targetThreadId,
          sourcePoint: { type: "latest_stable" },
          ...(sideChat ? { sideChat } : {}),
          createdBy: "user",
          creationSource: "web",
        });
      yield* send(id);
      // The scripted provider cannot fork a session, so the side chat opens during the first turn.
      const side = ThreadId.make("side");
      yield* fork(id, side, true);
      yield* finishTurn(turns[0]!);
      yield* send(side);
      const turn = turns.at(-1)!;
      assert.equal(turn.turn.threadId, side);
      const { thread } = yield* orchestrator.getThreadProjection(side);
      assert.equal(thread.projectId, coordinatorProject);
      // It is an ordinary side chat: nothing keeps it.
      assert.isNull(thread.pinnedAt);
      yield* finishTurn(turn);
      const second = ThreadId.make("second");
      assert.include(
        yield* refusal(fork(side, second, false)),
        "The Coordinator's folder holds only its own thread and its side chats.",
      );
      assert.isNull(yield* projections.findThread(second));

      // The work it starts belongs to the root project, like the Coordinator's own.
      yield* send(side);
      const task = yield* service.delegateTask(
        {
          ...scope,
          requestNamespace: "provider-session:side",
          thread: { ...scope.thread!, threadId: side },
        },
        { task: "Review the change." },
      );
      yield* worker.drain();
      const child = yield* orchestrator.getThreadProjection(task.childThreadId!);
      assert.equal(child.thread.projectId, rootProject);
      yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: commandId(),
        threadId: side,
      });
      assert.isNull((yield* orchestrator.getThreadProjection(id)).thread.deletedAt);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("clears the Coordinator's context and keeps the earlier messages", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { send, turns } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(id);
      yield* finishTurn(turns[0]!);
      const before = yield* orchestrator.getThreadProjection(id);
      yield* send(id, true);
      yield* finishTurn(turns[1]!);
      const after = yield* orchestrator.getThreadProjection(id);
      assert.lengthOf(turns, 2);
      assert.equal(turns[1]!.turn.threadId, id);
      assert.notEqual(turns[1]!.turn.providerThread.id, turns[0]!.turn.providerThread.id);
      assert.isTrue(after.runs[1]!.freshContext);
      assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages);
      assert.deepEqual(after.thread.pinnedAt, before.thread.pinnedAt);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("shows the Coordinator's project to clients and offers it to nobody else", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { coordinatorProject, rootProject } = server;
    yield* Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const ids = (rows: ReadonlyArray<{ readonly id: ProjectId }>) => rows.map(({ id }) => id);
      assert.sameMembers(ids(yield* projects.listShells()), [rootProject, coordinatorProject]);
      assert.deepEqual(Hosting.folders?.mainChat, { threadId: id, projectId: coordinatorProject });

      // The CLI and the agents' tools.
      assert.deepEqual(ids((yield* projects.snapshot).projects), [rootProject]);
      const toolkit = yield* ProjectToolkit;
      const listed = yield* toolkit
        .handle("t3_project_list", {})
        .pipe(Stream.unwrap, Stream.runCollect);
      const { result } = listed.at(-1)!;
      assert("projects" in result);
      assert.deepEqual(ids(result.projects), [rootProject]);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts the Coordinator's threads and tasks in the root project", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { commandId, coordinator, coordinatorProject, rootProject, scope, send } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      // Its own folder named as its checkout must not follow the work it starts.
      yield* orchestrator.dispatch({
        type: "thread.workspace.move",
        commandId: commandId(),
        threadId: id,
        projectId: coordinatorProject,
        worktreePath: coordinator,
        expectedProjectId: coordinatorProject,
        expectedWorktreePath: null,
      });
      yield* send(id);
      const projectOf = (threadId: ThreadId) =>
        orchestrator
          .getThreadProjection(threadId)
          .pipe(Effect.map(({ thread }) => thread.projectId));

      const task = yield* service.delegateTask(scope, { task: "Review the change." });
      yield* worker.drain();
      assert.equal(yield* projectOf(task.childThreadId!), rootProject);
      assert.include(
        server.turns.map(({ turn }) => turn.threadId),
        task.childThreadId,
      );

      const created = yield* service.createThreads(scope, {
        threads: [{ prompt: "Start work." }],
      });
      assert.equal(yield* projectOf(created.threads[0]!.threadId), rootProject);
      const parent = yield* orchestrator.getThreadProjection(id);
      assert.include(
        parent.turnItems.flatMap((item) =>
          item.type === "thread_created" ? [item.targetThreadId] : [],
        ),
        created.threads[0]!.threadId,
      );

      const toolkit = yield* ProjectToolkit;
      const launched = yield* toolkit
        .handle("t3_thread_launch", { title: "Launched", message: "Start work." })
        .pipe(Stream.unwrap, Stream.runCollect);
      const result = launched.at(-1)!.result;
      assert.nestedPropertyVal(result, "projectId", rootProject);

      // Naming the Coordinator's project itself is refused in words the agent can act on.
      const named = yield* toolkit
        .handle("t3_thread_launch", {
          title: "Second",
          message: "Start work.",
          projectId: coordinatorProject,
        })
        .pipe(Stream.unwrap, Stream.runCollect);
      assert.nestedPropertyVal(
        named.at(-1)!.result,
        "message",
        "The Coordinator's folder holds only its own thread and its side chats.",
      );

      const unbound = yield* service.scheduleTask(scope, {
        title: "Unbound",
        prompt: "Report.",
        schedule: { type: "interval", everyMs: 3_600_000 },
        bindToCurrentThread: false,
      });
      assert.equal(unbound.projectId, rootProject);
      const bound = yield* service.scheduleTask(scope, {
        title: "Bound",
        prompt: "Look around.",
        schedule: { type: "interval", everyMs: 3_600_000 },
      });
      assert.equal(bound.projectId, coordinatorProject);
      // It sees both, wherever they live.
      const listed = yield* service.listScheduledTasks(scope, {});
      assert.sameMembers(
        listed.tasks.map((row) => row.scheduledTaskId),
        [unbound.scheduledTaskId, bound.scheduledTaskId],
      );
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("runs scheduled tasks in the root folder although it holds a repository", () =>
  Effect.gen(function* () {
    const { rootProject, scope, send, services } = yield* startedServer();
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const git = yield* GitVcsDriver.GitVcsDriver;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      // A repository that a worktree could check out is what makes T3 plan one for each run.
      const repository = `${Hosting.folders!.root}/organizations/example`;
      yield* fs.makeDirectory(repository, { recursive: true });
      const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.test"];
      for (const args of [
        ["init", "-b", "main"],
        [...identity, "commit", "--allow-empty", "-m", "Start"],
      ]) {
        yield* git.execute({ operation: "scheduled-task-test", cwd: repository, args });
      }
      yield* send(id);
      const schedule = { type: "interval", everyMs: 3_600_000 } as const;
      const agents = yield* service.scheduleTask(scope, {
        title: "From an agent",
        prompt: "Report.",
        schedule,
        bindToCurrentThread: false,
      });
      const forms = yield* tasks.upsert({
        title: "From the task form",
        prompt: "Report.",
        enabled: true,
        schedule,
        projectId: rootProject,
        threadId: null,
        workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      for (const taskId of [agents.scheduledTaskId, forms.task.id]) {
        const { task } = yield* tasks.runNow({ id: taskId });
        assert.deepInclude(task, { lastRunStatus: "succeeded", lastRunError: null });
        const { threads } = yield* orchestrator.getShellSnapshot();
        assert.deepInclude(
          threads.find((thread) => thread.title === task.title),
          { projectId: rootProject, worktreePath: null },
        );
      }
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([
  ["", false],
  [" while it is missing", true],
] as const)(
  "saves no scheduled task that would open threads in the Coordinator's folder%s",
  ([, missing]) =>
    Effect.gen(function* () {
      const server = yield* startedServer();
      const { commandId, coordinatorProject, createThread, rootProject, scope, send } = server;
      yield* Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const tasks = yield* ScheduledTaskService.ScheduledTaskService;
        const only = "The Coordinator's folder holds only its own thread and its side chats.";
        const schedule = { type: "interval", everyMs: 3_600_000 } as const;
        const task = {
          title: "Report",
          prompt: "Report.",
          enabled: true,
          schedule,
          projectId: coordinatorProject,
          threadId: null,
          threadMode: "new_thread",
          workspaceStrategy: { type: "root" },
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
        } as const;
        const other = ThreadId.make("other");
        yield* createThread(other, rootProject);
        yield* send(id);
        yield* send(other);
        const fromOther: McpInvocationScope = {
          ...scope,
          requestNamespace: "provider-session:other",
          thread: { ...scope.thread!, threadId: other },
        };
        if (missing) {
          // A start without the folder archives its project and leaves the thread in it.
          const { root, buddy } = Hosting.folders!;
          vi.spyOn(Hosting, "folders", "get").mockReturnValue({
            root,
            buddy,
            coordinatorStopped: true,
          });
          const input = { projectId: rootProject, workspaceRoot: root, title: "Lazurio" };
          yield* projects.bootstrap({ ...input, commandId: commandId() });
        }
        const home = Option.getOrThrow(yield* projects.getById(coordinatorProject));
        assert.equal(home.archivedAt != null, missing);

        assert.include(yield* refusal(tasks.upsert(task)), only);
        for (const caller of [scope, fromOther]) {
          assert.include(
            yield* refusal(
              service.scheduleTask(caller, {
                prompt: "Report.",
                schedule,
                projectId: coordinatorProject,
                bindToCurrentThread: false,
              }),
            ),
            only,
          );
        }
        assert.deepEqual((yield* tasks.list()).tasks, []);

        // Unbound from the Coordinator's thread, a task opens its threads in the root project.
        const bind = tasks.upsert({ ...task, threadId: id, threadMode: "continue" });
        const client: McpInvocationScope = {
          environmentId,
          requestNamespace: "client:external",
          thread: undefined,
          client: {
            sessionId: "external",
            label: "External",
            access: "full-access",
            linked: false,
            hostedAppUrl: undefined,
          },
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        };
        for (const unbind of [
          ...[scope, fromOther, client].map(
            (caller) => (scheduledTaskId: ScheduledTaskId) =>
              service.updateScheduledTask(caller, { scheduledTaskId, bindToCurrentThread: false }),
          ),
          // As the web's task form saves it.
          (taskId: ScheduledTaskId) => tasks.upsert({ ...task, id: taskId, unbindThread: true }),
        ]) {
          const { task: bound } = yield* bind;
          assert.deepInclude(bound, { projectId: coordinatorProject, threadId: id });
          yield* unbind(bound.id);
          const { tasks: saved } = yield* tasks.list();
          assert.deepInclude(
            saved.find((candidate) => candidate.id === bound.id),
            { projectId: rootProject, threadId: null, workspaceStrategy: { type: "root" } },
          );
        }
      }).pipe(Effect.provide(server.services));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("takes no moved thread into the Coordinator's folder", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { buddy, commandId, createThread, coordinatorProject, rootProject } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projects = yield* ProjectService.ProjectService;
      const only = "The Coordinator's folder holds only its own thread and its side chats.";
      const managed = Hosting.folders;
      const buddyProject = ProjectId.make("project:buddy");
      const fromRoot = ThreadId.make("from-root");
      const fromBuddy = ThreadId.make("from-buddy");
      // Both threads date from before the host managed the folders.
      vi.spyOn(Hosting, "folders", "get").mockReturnValue(undefined);
      yield* projects.create({
        commandId: commandId(),
        projectId: buddyProject,
        title: "Buddy",
        workspaceRoot: buddy,
      });
      yield* createThread(fromRoot, rootProject);
      yield* createThread(fromBuddy, buddyProject);
      vi.spyOn(Hosting, "folders", "get").mockReturnValue(managed);

      const threads = orchestrator
        .getShellSnapshot()
        .pipe(Effect.map((shell) => shell.threads.map(({ id, projectId }) => [id, projectId])));
      const before = yield* threads;
      for (const [threadId, expectedProjectId] of [
        [fromRoot, rootProject],
        [fromBuddy, buddyProject],
      ] as const) {
        assert.include(
          yield* refusal(
            orchestrator.dispatch({
              type: "thread.workspace.move",
              commandId: commandId(),
              threadId,
              projectId: coordinatorProject,
              worktreePath: null,
              expectedProjectId,
              expectedWorktreePath: null,
            }),
          ),
          only,
        );
      }

      // Another environment moves its thread here, as a linked client.
      const toolkit = yield* ProjectToolkit;
      const imported = yield* toolkit
        .handle("t3_thread_import", {
          source: {
            environmentId: EnvironmentId.make("environment:other"),
            threadId: ThreadId.make("there"),
            handoffId: "move-in",
          },
          projectId: coordinatorProject,
          title: "Moved",
          modelSelection,
          messages: [],
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            environmentId,
            requestNamespace: "client:linked",
            thread: undefined,
            client: {
              sessionId: "linked",
              label: "Other",
              access: "full-access",
              linked: true,
              hostedAppUrl: undefined,
            },
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 1,
          }),
        );
      const result = imported.at(-1)!.result;
      // The sender takes this code as proof that no thread landed, and keeps its own.
      assert.nestedPropertyVal(result, "code", "thread_not_found");
      assert.nestedPropertyVal(result, "message", only);
      assert.deepEqual(yield* threads, before);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps the Coordinator's thread permanent and pinned", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { commandId, coordinator, createThread, coordinatorProject, rootProject } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projects = yield* ProjectService.ProjectService;
      const thread = orchestrator.getThreadProjection(id).pipe(Effect.map(({ thread }) => thread));
      const before = yield* thread;
      assert.equal(before.title, "Chat Coordinator");
      assert.isNotNull(before.pinnedAt);
      assert.isNotNull(before.autoSettleDisabledAt);
      const idle = ThreadId.make("idle");
      yield* createThread(idle, rootProject);
      for (const change of [
        { type: "thread.archive" },
        { type: "thread.delete" },
        { type: "thread.unpin" },
        { type: "thread.settle" },
        { type: "thread.snooze", snoozedUntil: "2100-01-01T00:00:00.000Z" },
        { type: "thread.auto-settle.set", enabled: true },
      ] as const) {
        assert.include(
          yield* refusal(
            orchestrator.dispatch({ ...change, commandId: commandId(), threadId: id }),
          ),
          "The Coordinator's thread is permanent.",
          change.type,
        );
      }
      assert.include(
        yield* refusal(
          orchestrator.dispatch({
            type: "thread.handoff.update",
            commandId: commandId(),
            threadId: id,
            expected: null,
            handoff: {
              state: "pending",
              handoffId: "move",
              environmentId: EnvironmentId.make("environment:other"),
              label: "Other",
            },
          }),
        ),
        "The Coordinator's thread is permanent.",
      );
      for (const [threadId, projectId, reason] of [
        [id, rootProject, "The Coordinator's thread works only in its own folder."],
        [
          idle,
          coordinatorProject,
          "The Coordinator's folder holds only its own thread and its side chats.",
        ],
      ] as const) {
        assert.include(
          yield* refusal(
            orchestrator.dispatch({
              type: "thread.workspace.move",
              commandId: commandId(),
              threadId,
              projectId,
              worktreePath: null,
              expectedProjectId: threadId === id ? coordinatorProject : rootProject,
              expectedWorktreePath: null,
            }),
          ),
          reason,
        );
      }
      const project = { projectId: coordinatorProject, commandId: commandId() };
      for (const change of [
        projects.update({ ...project, archived: true }),
        projects.delete({ ...project, force: true }),
      ]) {
        assert.include(yield* refusal(change), "The managed Folder determines the active project.");
      }
      assert.deepEqual(yield* thread, before);
      assert.include(
        yield* refusal(
          Effect.flatMap(VcsProvisioningService.VcsProvisioningService, (vcs) =>
            vcs.initRepository({ cwd: coordinator }),
          ),
        ),
        "Cannot initialize a repository at a managed root.",
      );

      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: commandId(),
        threadId: id,
        title: "Ada",
      });
      yield* orchestrator.dispatch({
        type: "thread.pin.reorder",
        commandId: commandId(),
        threadId: id,
        orderKey: "a0",
      });
      assert.deepInclude(yield* thread, { title: "Ada", pinOrderKey: "a0" });

      // Only the sweep sees the later date; moving the shared clock would run every other timer.
      const clock = yield* Clock.Clock;
      const later = 60 * 24 * 60 * 60 * 1_000;
      const eventSink = yield* EventSink.EventSinkV2;
      const afterSequence = yield* eventSink.latestSequence();
      const settlement = yield* ThreadSettlementService.make.pipe(
        Effect.tap((service) => service.start()),
        Effect.provideService(Clock.Clock, {
          ...clock,
          sleep: (duration) => clock.sleep(duration),
          currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() + later,
          currentTimeMillis: Effect.map(clock.currentTimeMillis, (now) => now + later),
        }),
      );
      // The sweep settles an ordinary idle thread and leaves the Coordinator's.
      yield* eventSink.stream({ afterSequence }).pipe(
        Stream.filter(({ event }) => event.type === "thread.settled" && event.threadId === idle),
        Stream.take(1),
        Stream.runDrain,
      );
      yield* settlement.drain;
      assert.isNull((yield* thread).settledOverride);
    }).pipe(Effect.provide(layerSettlement), Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps the Coordinator on the default model until its first run or a pick", () =>
  Effect.gen(function* () {
    const { commandId, rootProject, send, services } = yield* startedServer();
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const settings = yield* ServerSettings.ServerSettingsService;
      const threads = yield* ProjectionStore.ProjectionStoreV2;
      const model = threads.getThread(id).pipe(Effect.map((thread) => thread.modelSelection.model));
      const pick = (name: string) =>
        orchestrator.dispatch({
          type: "thread.model-selection.set",
          commandId: commandId(),
          threadId: id,
          modelSelection: { instanceId, model: name },
        });
      /**
       * Changes the default and waits for the server's try to move the thread there. Says whether the
       * try failed. It starts while `other` is in its commit, which holds the thread's lock.
       */
      const setDefault = Effect.fn("test.setDefault")(function* <E = never, R = never>(
        name: string,
        other?: Effect.Effect<unknown, E, R>,
        instance = instanceId,
      ) {
        const committing = yield* Deferred.make<void>();
        const tried = yield* Deferred.make<boolean>();
        const move = orchestrator.changeModelBeforeFirstRun;
        vi.spyOn(orchestrator, "changeModelBeforeFirstRun").mockImplementationOnce((input) =>
          Deferred.await(committing).pipe(
            Effect.andThen(move(input)),
            Effect.onExit((exit) => Deferred.succeed(tried, Exit.isFailure(exit))),
          ),
        );
        yield* settings.updateProjectSettingsOverrides(rootProject, (current) => ({
          ...current,
          defaultModelSelection: { instanceId: instance, model: name },
        }));
        if (other === undefined) {
          yield* Deferred.succeed(committing, undefined);
        } else {
          const commit = eventSink.commitCommand;
          vi.spyOn(eventSink, "commitCommand").mockImplementationOnce((input) =>
            Deferred.succeed(committing, undefined).pipe(
              Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 1_000 })),
              Effect.andThen(commit(input)),
            ),
          );
          yield* other;
        }
        return yield* Deferred.await(tried);
      });

      // The host sets the default once the server runs. One that no adapter runs changes nothing.
      assert.equal(yield* model, modelSelection.model);
      const noAdapter = ProviderInstanceId.make("codex");
      assert.isTrue(yield* setDefault("no-adapter", undefined, noAdapter));
      assert.equal(yield* model, modelSelection.model);
      assert.isFalse(yield* setDefault("default-1"));
      assert.equal(yield* model, "default-1");
      // A pick stays when the default changes. Back on the default the thread follows again.
      yield* pick("picked");
      yield* setDefault("default-2");
      assert.equal(yield* model, "picked");
      yield* pick("default-2");
      yield* setDefault("default-3");
      assert.equal(yield* model, "default-3");
      // So does a pick made in the moment the server moves the thread.
      yield* setDefault("default-4", pick("picked"));
      assert.equal(yield* model, "picked");
      // The first run keeps its model too, also when it starts in that moment.
      yield* pick("default-4");
      yield* setDefault("default-5", send(id));
      assert.equal(yield* model, "default-4");
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts the Coordinator on the latest default and keeps a pick over a restart", () =>
  Effect.gen(function* () {
    const latest = { instanceId, model: "latest" };
    const { commandId, services } = yield* startedServer(
      Effect.flatMap(ServerSettings.ServerSettingsService, (settings) =>
        settings.updateSettings({ defaultModelSelection: latest }),
      ).pipe(Effect.orDie),
    );
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threads = yield* ProjectionStore.ProjectionStoreV2;
      const model = threads.getThread(id).pipe(Effect.map((thread) => thread.modelSelection));
      assert.deepEqual(yield* model, latest);
      const picked = { instanceId, model: "picked" };
      yield* orchestrator.dispatch({
        type: "thread.model-selection.set",
        commandId: commandId(),
        threadId: id,
        modelSelection: picked,
      });
      yield* startMainChat(modelSelection);
      assert.deepEqual(yield* model, picked);
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("tells the Coordinator's agent at once that its thread stays open", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { commandId, send } = server;
    yield* Effect.gen(function* () {
      const threads = yield* ThreadManagement.ThreadManagementService;
      yield* send(id);
      for (const action of ["settle", "archive"] as const) {
        assert.include(
          yield* refusal(
            threads.closeThread({ action, threadId: id, commandId: commandId(), byOwnAgent: true }),
          ),
          "The Coordinator's thread is permanent.",
          action,
        );
      }
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("resumes the Coordinator's thread after a usage limit without snoozing it", () =>
  Effect.gen(function* () {
    const server = yield* startedServer();
    const { commandId, send, turns } = server;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const thread = orchestrator.getThreadProjection(id).pipe(Effect.map(({ thread }) => thread));
      const resetAt = "2100-01-01T00:00:00.000Z";
      yield* send(id);
      const run = yield* finishTurn(turns[0]!, {
        class: "usage_limit",
        message: "Plan limit reached.",
        code: "usageLimitExceeded",
        retryable: null,
        resetAt,
      });
      const recovery = { runId: run.id, resetAt, autoResume: true, snooze: true };
      assert.include(
        yield* refusal(
          orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: commandId(),
            threadId: id,
            limitRecovery: recovery,
          }),
        ),
        "The Coordinator's thread is permanent.",
      );
      // The setting that snoozes every limited thread keeps only the resume here.
      yield* orchestrator.autoArmLimitRecovery({
        commandId: commandId(),
        threadId: id,
        limitRecovery: recovery,
      });
      const armed = yield* thread;
      assert.deepInclude(armed.limitRecovery, { runId: run.id, autoResume: true, snooze: false });
      assert.isNull(armed.snoozedUntil ?? null);
    }).pipe(Effect.provide(server.services));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

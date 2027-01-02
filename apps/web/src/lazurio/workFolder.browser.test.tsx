// oxlint-disable t3code/no-mock-soup-in-tests -- The whole app runs here; only its connection is fake, as in the other tests of the whole app.
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { AuthSourceControlWriteScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import type { GitPreparePullRequestThreadInput } from "@t3tools/contracts/git";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
// The routes load these lazily; importing them here keeps their first transform out of the timeout.
import "~/components/ChatView";
import "~/components/pullRequest/PullRequestsPage";
import "~/components/settings/ScheduledTasksSettings";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { fakeApprovals } from "../../test/fakeApprovals";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const LAZURIO = { managed: { lazurioManagedFolder: "/workspace/render" } };
const places = [
  { where: "in a Lazurio Environment", environment: LAZURIO, asks: false, strategy: "root" },
  { where: "outside one", environment: {}, asks: true, strategy: "worktree" },
];
const workspace = page.getByRole("combobox", { name: "Workspace", exact: true });

it.each(places)("starts a Chat whose draft asks for a worktree $where", async (given) => {
  await page.viewport(1280, 800);
  const launched: OrchestrationV2ThreadLaunchInput[] = [];
  using _environment = installFakeEnvironment([], given.environment);
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      launched.push(input);
      return Effect.interrupt;
    },
  );
  const draftId = DraftId.make(`draft-${given.strategy}`);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make(`thread-${given.strategy}`),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  await using _app = await openApp(`/draft/${draftId}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  if (given.asks) await expect.element(workspace).toHaveTextContent("New worktree");
  else await expect.element(workspace).not.toBeInTheDocument();

  await userEvent.click(editor);
  await cdp().send("Input.insertText", { text: "Start" });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(launched.map((input) => input.workspaceStrategy.type)).toEqual([given.strategy]),
  );
});

it.each(places)("saves a new scheduled task $where", async (given) => {
  await page.viewport(1280, 900);
  const saved: ScheduledTaskUpsertInput[] = [];
  using _environment = installFakeEnvironment([], given.environment);
  using _tasks = answerRpc(WS_METHODS.scheduledTasksSubscribe, () =>
    Stream.concat(Stream.succeed({ tasks: [], timeZone: "UTC" }), Stream.never),
  );
  using _save = answerRpc(WS_METHODS.scheduledTasksUpsert, (input: ScheduledTaskUpsertInput) => {
    saved.push(input);
    return Effect.interrupt;
  });
  await using _app = await openApp("/settings/scheduled-tasks");
  await userEvent.click(page.getByRole("button", { name: "New task" }));
  const form = page.getByRole("dialog", { name: "New task" });
  await expect.element(form.getByRole("combobox", { name: "Project" })).toHaveTextContent("render");
  if (given.asks) await expect.element(form.getByText("Create a new worktree")).toBeVisible();
  // Neither the form nor the page behind it speaks of a workspace where nobody can choose one.
  expect(/worktree|workspace/i.test(document.body.innerText)).toBe(given.asks);

  await userEvent.fill(form.getByRole("textbox", { name: "Name" }), "Daily note");
  await userEvent.fill(form.getByRole("textbox", { name: "Prompt" }), "Write the daily note");
  await userEvent.click(form.getByRole("button", { name: "Create task" }));
  await vi.waitFor(() =>
    expect(saved.map((input) => input.workspaceStrategy.type)).toEqual([given.strategy]),
  );
});

it.each(places)("hands a pull request's conflicts to a new Chat $where", async (given) => {
  await page.viewport(1440, 900);
  const prepared: GitPreparePullRequestThreadInput[] = [];
  using github = fakeApprovals();
  github.detail = { ...github.detail, mergeability: "conflicting" };
  // Without a checkout to prepare, the right to write to Git is not needed.
  const scopes = AuthStandardClientScopes.filter(
    (scope) => given.asks || scope !== AuthSourceControlWriteScope,
  );
  using _environment = installFakeEnvironment([], { ...given.environment, scopes });
  using _prepare = answerRpc(
    WS_METHODS.gitPreparePullRequestThread,
    (input: GitPreparePullRequestThreadInput) => {
      prepared.push(input);
      return Effect.never;
    },
  );
  const search = new URLSearchParams({
    involvement: "all",
    state: "all",
    repository: "acme/web",
    number: "42",
    selectedHost: "github.com",
    selectedProjectId: PROJECT_ID,
    selectedEnvironmentId: ENVIRONMENT_ID,
  });
  await using app = await openApp(`/pull-requests?${search}`);
  const resolve = page.getByRole("button", { name: "Resolve conflicts" });
  await expect.element(resolve).toBeEnabled();
  expect(page.getByRole("button", { name: "Check out", exact: true }).elements()).toHaveLength(
    given.asks ? 1 : 0,
  );
  await userEvent.click(resolve);
  await vi.waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/draft\//));
  if (given.asks) {
    await vi.waitFor(() => expect(prepared.map(({ mode }) => mode)).toEqual(["worktree"]));
    return;
  }
  // The agent is told to make the checkout, and nothing asks the server for one.
  await expect
    .element(page.getByTestId("composer-editor").getByText(/check it out first/))
    .toBeVisible();
  expect(prepared).toEqual([]);
});

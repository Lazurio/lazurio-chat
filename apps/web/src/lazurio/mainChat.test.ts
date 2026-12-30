import {
  getShellArrayReplacementIndex,
  replaceShellArrayAt,
} from "@t3tools/client-runtime/state/shell-reducer";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
} from "~/components/threadActionMenu.logic";
import {
  homeStartProject,
  mainChatKeys,
  mainChatMenuItems,
  newThreadProject,
  presentMainChat,
  presentThreads,
  splitMainChats,
} from "./mainChat";

const environmentId = EnvironmentId.make("local");
const project = (id: string, workspaceRoot: string, archivedAt: string | null = null) => ({
  id: ProjectId.make(id),
  environmentId,
  workspaceRoot,
  archivedAt,
});
const coordinator = project("coordinator", "/coordinator");
const root = project("root", "/lazurio");
const projects = [
  { ...root, environmentId: EnvironmentId.make("other") },
  project("archived", "/lazurio", "2026-01-01T00:00:00.000Z"),
  coordinator,
  root,
];
const config = {
  lazurioManagedFolder: "/lazurio",
  lazurioMainChat: { threadId: ThreadId.make("main"), projectId: coordinator.id },
};

it("opens a new thread in the managed Folder instead of the main Chat's project", () => {
  expect(newThreadProject(coordinator, projects, config)).toBe(root);
  expect(newThreadProject(root, projects, config)).toBe(root);
});

it("keeps the project where there is no main Chat", () => {
  expect(newThreadProject(coordinator, projects, { lazurioManagedFolder: "/lazurio" })).toBe(
    coordinator,
  );
  expect(newThreadProject(coordinator, projects, undefined)).toBe(coordinator);
});

it("starts the home page's draft only where a thread can open", () => {
  expect(homeStartProject(coordinator, projects, config, "connected")).toBe(root);
  expect(homeStartProject(root, projects, config, "connected")).toBe(root);
  // The Folder's project is not listed yet.
  expect(homeStartProject(coordinator, [coordinator], config, "connected")).toBeNull();
  expect(homeStartProject(root, projects, {}, "connected")).toBe(root);
});

it.each([
  ["available", null],
  ["connecting", null],
  ["connected", null],
  ["reconnecting", coordinator],
  ["offline", coordinator],
] as const)("waits for the config of an Environment that is %s", (phase, expected) => {
  expect(homeStartProject(coordinator, projects, null, phase)).toBe(expected);
});

it("starts the draft before the connection where there is only one project to pick", () => {
  const lone = projects.filter((candidate) => candidate !== coordinator);
  expect(homeStartProject(root, lone, null, "connecting")).toBe(root);
});

it("puts the main Chat of the Environment that serves Chat first", () => {
  const other = EnvironmentId.make("other");
  const configs = new Map<EnvironmentId, Partial<typeof config>>([
    [other, config],
    [EnvironmentId.make("plain"), {}],
    [environmentId, config],
  ]);
  expect(mainChatKeys(configs, environmentId)).toEqual(["local:main", "other:main"]);
  expect(mainChatKeys(configs, null)).toEqual(["other:main", "local:main"]);
});

it("takes the main Chats out of the pinned threads, in the order of the Environments", () => {
  const pinned = ["other-main", "a", "own-main", "b"];
  expect(splitMainChats(pinned, ["own-main", "other-main"], String)).toEqual({
    mainChats: ["own-main", "other-main"],
    pinnedThreads: ["a", "b"],
  });
  // The order of the others is the very same list, so nothing else sees a change.
  expect(splitMainChats(pinned, [], String).pinnedThreads).toBe(pinned);
});

it("translates only the default title and shows no group", () => {
  const shell = (title: string) =>
    ({ title, group: { id: "group", name: "Group" } }) as unknown as OrchestrationV2ThreadShell;
  expect(presentMainChat(shell("Chat Coordinator"), "Koordinátor Chatu")).toEqual({
    title: "Koordinátor Chatu",
    group: null,
  });
  expect(presentMainChat(shell("My desk"), "Koordinátor Chatu").title).toBe("My desk");
});

it("leaves the lists their shortcuts for what did not change", () => {
  const shell = (id: string, title = id) =>
    ({ id: ThreadId.make(id), title, group: null }) as unknown as OrchestrationV2ThreadShell;
  const main = shell("main", "Chat Coordinator");
  const present = (
    source: ReadonlyArray<OrchestrationV2ThreadShell>,
    previous?: ReturnType<typeof presentThreads>,
  ) => presentThreads(source, main.id, "Koordinátor Chatu", previous);

  const first = present([shell("a"), main, shell("b")]);
  expect(first.threads.map(({ title }) => title)).toEqual(["a", "Koordinátor Chatu", "b"]);
  expect(present(first.source, first)).toBe(first);

  // One replaced row, as each streamed update brings: first another Chat's, then its own.
  const second = present(replaceShellArrayAt(first.source, 2, shell("b", "renamed")), first);
  expect(getShellArrayReplacementIndex(first.threads, second.threads)).toBe(2);
  expect(second.threads[1]).toBe(first.threads[1]);
  const third = present(replaceShellArrayAt(second.source, 1, { ...main, branch: "x" }), second);
  expect(getShellArrayReplacementIndex(second.threads, third.threads)).toBe(1);
  expect(third.threads[1]).toMatchObject({ title: "Koordinátor Chatu", branch: "x" });

  // Any other change goes through the whole list, and still keeps the row.
  const fourth = present([...third.source, shell("c")], third);
  expect(fourth.threads[1]).toBe(third.threads[1]);
  expect(fourth.threads).toHaveLength(4);

  // With nothing to present it is the very same list.
  expect(presentThreads(first.source, main.id, "Chat Coordinator").threads).toBe(first.source);
  const others = [shell("a")];
  expect(present(others).threads).toBe(others);
});

it("leaves of every action that T3 Code offers only what the main Chat can do", () => {
  const everything = {
    canOperate: true,
    canFind: true,
    canPopout: true,
    grouped: true,
    branch: "main",
    isPinned: true,
    isSettled: false,
    autoSettleEnabled: true,
    isSnoozed: false,
    canSnoozeNow: true,
    isRegeneratingTitle: false,
    isRunning: false,
    hasCompletedRun: true,
    supports: {
      settlement: true,
      autoSettleOptOut: true,
      snooze: true,
      pinning: true,
      titleRegeneration: true,
    },
    snoozePresets: [],
    canShareWithGuest: true,
    canContinueElsewhere: true,
    canMoveWorkspace: true,
    canTurnIntoProject: true,
  };
  const groups = [{ id: "desk", name: "Desk" }];
  const undone = { ...everything, isPinned: false, isSettled: true, isSnoozed: true, groups };
  const kept = (items: ReadonlyArray<ContextMenuItem<string>>) =>
    mainChatMenuItems(items).map(({ id }) => id);

  const header = ["find", "popout", "rename", "mark-unread", "share-guest", "copy-thread", "copy"];
  expect(kept(buildThreadActionMenuItems(everything))).toEqual(header);
  expect(kept(buildThreadActionMenuItems(undone))).toEqual(header);
  const row = ["mark-unread", "rename", "popout", "share-guest", "copy-thread", "copy"];
  for (const state of [everything, undone]) {
    expect(kept(buildSidebarThreadMenuItems({ ...state, confirmsDelete: true }))).toEqual(row);
  }
});

it("leaves in a menu what the main Chat can do", () => {
  const item = (id: string, rest = {}) => ({ id, label: id, ...rest });
  expect(
    mainChatMenuItems([
      item("unpin"),
      item("rename", { separatorBefore: true }),
      item("settle", { separatorBefore: true }),
      item("copy-link"),
      item("more", { children: [item("archive"), item("copy-id")] }),
      item("groups", { children: [item("group-1")] }),
      item("organize", { children: [item("delete")] }),
      item("copy", { children: [item("copy-path"), item("copy-branch")] }),
      item("delete", { separatorBefore: true }),
    ]),
  ).toEqual([
    item("rename", { separatorBefore: false }),
    item("copy-link", { separatorBefore: true }),
    item("copy-id", { separatorBefore: false }),
    item("copy", {
      separatorBefore: false,
      children: [
        item("copy-path", { separatorBefore: false }),
        item("copy-branch", { separatorBefore: false }),
      ],
    }),
  ]);
});

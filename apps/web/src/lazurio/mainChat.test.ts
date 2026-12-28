import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  homeStartProject,
  mainChatKeys,
  mainChatMenuItems,
  newThreadProject,
  presentMainChat,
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

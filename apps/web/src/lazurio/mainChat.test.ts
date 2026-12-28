import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { homeStartProject, newThreadProject } from "./mainChat";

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

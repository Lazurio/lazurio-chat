import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type { AnyRouter } from "@tanstack/react-router";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import * as settings from "~/hooks/useSettings";
import * as entities from "~/state/entities";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { environmentProjects } from "~/state/projects";
import { primaryServerConfigAtom } from "~/state/server";
import type { Project } from "~/types";
import { folderProjectAtom, openMessage } from "./compose";

const HERE = EnvironmentId.make("here");
const FOLDER = "/home/ada/Lazurio";
const REF = scopeProjectRef(HERE, ProjectId.make("folder"));

const project = (id: string, change: Partial<Project> = {}): Project => ({
  id: ProjectId.make(id),
  environmentId: HERE,
  title: id,
  workspaceRoot: FOLDER,
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
  ...change,
});

/** Chat with the Folder's project, and the drafts that it opened. */
function chat() {
  const stack = new DisposableStack();
  stack.use(vi.spyOn(settings, "getClientSettings")).mockReturnValue(DEFAULT_CLIENT_SETTINGS);
  stack.use(vi.spyOn(entities, "readProjects")).mockReturnValue([project("folder")] as never);
  const opened: string[] = [];
  const state = { matches: [{ params: {} as Record<string, string> }], location: { state: {} } };
  const navigate = vi.fn(async ({ params }: { params: { draftId: string } }) => {
    opened.push(params.draftId);
    state.matches = [{ params }];
  });
  const drafts = () => useComposerDraftStore.getState();
  return {
    open: (text: string) => openMessage({ state, navigate } as unknown as AnyRouter, REF, text),
    opened,
    navigate,
    text: (id: string | undefined) => drafts().getComposerDraft(DraftId.make(id!))?.prompt,
    write: (id: string | undefined, text: string) => drafts().setPrompt(DraftId.make(id!), text),
    [Symbol.dispose]: () => stack.dispose(),
  };
}

beforeEach(() => useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true));

it("takes a message only in the project of this Environment's Folder", () => {
  const folderProject = (projects: ReadonlyArray<Project>, config: object | null) =>
    AtomRegistry.make({
      initialValues: [
        [primaryEnvironmentIdAtom, HERE],
        [primaryServerConfigAtom, config],
        [environmentProjects.projectsAtom, projects],
      ],
    }).get(folderProjectAtom);
  const others = [
    project("other", { workspaceRoot: "/projects/other" }),
    project("away", { environmentId: EnvironmentId.make("away") }),
    project("archived", { archivedAt: "2026-01-02T00:00:00.000Z" }),
  ];
  const folder = { lazurioManagedFolder: FOLDER };
  expect(folderProject([...others, project("folder")], folder)).toEqual(REF);
  expect(folderProject(others, folder)).toBeNull();
  expect(folderProject([project("folder")], {})).toBeNull();
  expect(folderProject([project("folder")], null)).toBeNull();
});

it("puts the message in a new thread as it is written", async () => {
  using app = chat();
  expect(await app.open("Folder:\n\tas written")).toBe(true);
  expect(app.opened).toHaveLength(1);
  expect(app.text(app.opened[0])).toBe("Folder:\n\tas written");
});

it("never overwrites what the person wrote in a new thread", async () => {
  using app = chat();
  await app.open("First message");
  app.write(app.opened[0], "My own words");
  await app.open("Second message");
  expect(app.opened[1]).not.toBe(app.opened[0]);
  expect(app.text(app.opened[0])).toBe("My own words");
  expect(app.text(app.opened[1])).toBe("Second message");
});

it("opens one thread for a double click", async () => {
  using app = chat();
  expect(await Promise.all([app.open("Once"), app.open("Once")])).toEqual([true, null]);
  expect(app.opened).toHaveLength(1);
});

it("says that no thread opened, and takes the next message", async () => {
  using app = chat();
  app.navigate.mockRejectedValueOnce(new Error("The page did not load."));
  expect(await app.open("Not yet")).toBe(false);
  expect(await app.open("Now")).toBe(true);
});

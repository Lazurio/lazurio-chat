import type { Project } from "~/types";
import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import * as storage from "~/hooks/useLocalStorage";
import * as settings from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import * as entities from "~/state/entities";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import * as projectsState from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";
import { openMessage } from "./compose";

const HERE = EnvironmentId.make("here");
const FOLDER = "/home/ada/Lazurio";
const SCRATCH = "/home/ada/scratch";

const project = (id: string, workspaceRoot = `/projects/${id}`): Project => ({
  id: ProjectId.make(id),
  environmentId: HERE,
  title: id,
  workspaceRoot,
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
});

/** The app on `projects`, with the address of whatever it opened. */
function world(input: {
  readonly projects: ReadonlyArray<Project>;
  readonly folder?: string;
  readonly lastUsed?: string;
}) {
  const stack = new DisposableStack();
  const spy = <T extends Disposable>(value: T) => stack.use(value);
  spy(vi.spyOn(settings, "getClientSettings")).mockReturnValue(DEFAULT_CLIENT_SETTINGS);
  spy(vi.spyOn(entities, "readProjects")).mockReturnValue(input.projects as never);
  spy(vi.spyOn(storage, "getLocalStorageItem")).mockReturnValue(input.lastUsed ?? null);
  spy(vi.spyOn(projectsState, "defaultProjectFallbackReadyAtom")).mockReturnValue(Atom.make(true));
  const get = appAtomRegistry.get.bind(appAtomRegistry);
  spy(vi.spyOn(appAtomRegistry, "get")).mockImplementation(((atom: never) => {
    if (atom === primaryEnvironmentIdAtom) return HERE;
    if (atom === environmentServerConfigsAtom)
      return new Map([
        [
          HERE,
          { lazurioManagedFolder: input.folder, scratchWorkspaceRoot: SCRATCH, providers: [] },
        ],
      ]);
    return get(atom);
  }) as never);
  const opened: string[] = [];
  const state = { matches: [{ params: {} as Record<string, string> }], location: { state: {} } };
  const router = {
    state,
    navigate: async ({ params }: { params: { draftId: string } }) => {
      opened.push(params.draftId);
      state.matches = [{ params }];
    },
  } as unknown as AnyRouter;
  const drafts = () => useComposerDraftStore.getState();
  return {
    router,
    opened,
    leave: () => void (state.matches = [{ params: {} }]),
    text: (id: string | undefined) => drafts().getComposerDraft(DraftId.make(id!))?.prompt,
    project: (id: string | undefined) => drafts().getDraftSession(DraftId.make(id!))?.projectId,
    write: (id: string | undefined, text: string) => drafts().setPrompt(DraftId.make(id!), text),
    [Symbol.dispose]: () => stack.dispose(),
  };
}

beforeEach(() => useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true));

it("puts the message in a new thread of the Folder, whatever was used last", async () => {
  using app = world({
    projects: [project("other"), project("folder", FOLDER)],
    folder: FOLDER,
    lastUsed: "here:other",
  });
  expect(await openMessage(app.router, "Folder:\n\tas written")).toBe(true);
  expect(app.opened).toHaveLength(1);
  expect(app.text(app.opened[0])).toBe("Folder:\n\tas written");
  expect(app.project(app.opened[0])).toBe("folder");
});

it("never overwrites what the person wrote in a new thread", async () => {
  using app = world({ projects: [project("one")] });
  await openMessage(app.router, "First message");
  app.write(app.opened[0], "My own words");
  await openMessage(app.router, "Second message");
  expect(app.opened[1]).not.toBe(app.opened[0]);
  expect(app.text(app.opened[0])).toBe("My own words");
  expect(app.text(app.opened[1])).toBe("Second message");
});

it("opens one thread for a double click and for the same message again", async () => {
  using app = world({ projects: [project("one")] });
  await Promise.all([openMessage(app.router, "Once"), openMessage(app.router, "Once")]);
  expect(app.opened).toHaveLength(1);
  app.leave();
  await openMessage(app.router, "Once");
  expect(new Set(app.opened).size).toBe(1);
  // Changed by the person, it is theirs. The same message then starts anew.
  app.write(app.opened[0], "Once more");
  app.leave();
  await openMessage(app.router, "Once");
  expect(new Set(app.opened).size).toBe(2);
  expect(app.text(app.opened[0])).toBe("Once more");
});

it("starts without a Folder where a new thread would, but never without a project", async () => {
  const scratch = project("scratch", SCRATCH);
  {
    using app = world({
      projects: [scratch, project("one"), project("two")],
      lastUsed: "here:two",
    });
    await openMessage(app.router, "Last used");
    expect(app.project(app.opened[0])).toBe("two");
  }
  {
    using app = world({ projects: [scratch, project("one")], lastUsed: "here:scratch" });
    await openMessage(app.router, "Not in scratch");
    expect(app.project(app.opened[0])).toBe("one");
  }
});

it("says that it opened nothing where no project can take the message", async () => {
  const archived = { ...project("folder", FOLDER), archivedAt: "2026-01-02T00:00:00.000Z" };
  for (const input of [
    { projects: [project("scratch", SCRATCH)] },
    { projects: [project("other"), archived as Project], folder: FOLDER },
  ]) {
    using app = world(input);
    expect(await openMessage(app.router, "Nowhere")).toBe(false);
    expect(app.opened).toEqual([]);
  }
});

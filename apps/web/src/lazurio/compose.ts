import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { AnyRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";

import { createNewThreadHandler } from "~/hooks/useHandleNewThread";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { environmentProjects } from "~/state/projects";
import { primaryServerConfigAtom } from "~/state/server";

/**
 * The project of this Environment's Folder, the only one that takes a message from the Platform.
 * Null where Chat keeps no Folder, and until the Environment has said its projects.
 */
export const folderProjectAtom = Atom.make((get): ScopedProjectRef | null => {
  const here = get(primaryEnvironmentIdAtom);
  const folder = get(primaryServerConfigAtom)?.lazurioManagedFolder;
  const project = get(environmentProjects.projectsAtom).find(
    (candidate) =>
      candidate.environmentId === here &&
      candidate.workspaceRoot === folder &&
      candidate.archivedAt == null,
  );
  return project ? scopeProjectRef(project.environmentId, project.id) : null;
}).pipe(Atom.withLabel("lazurio-folder-project"));

let opening = false;

/**
 * Opens a new thread with the text in its composer and sends nothing. A draft that already holds
 * something stays as it is, as the thread then gets a draft of its own. Returns false where no
 * thread could be opened, and null for the second of two clicks, which does nothing.
 */
export async function openMessage(
  router: AnyRouter,
  project: ScopedProjectRef,
  text: string,
): Promise<boolean | null> {
  if (opening) return null;
  opening = true;
  try {
    return (await createNewThreadHandler(router)(project, { prompt: text })) !== null;
  } catch {
    return false;
  } finally {
    opening = false;
  }
}

import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AnyRouter } from "@tanstack/react-router";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import {
  createNewThreadHandler,
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
} from "~/hooks/useHandleNewThread";
import { getClientSettings } from "~/hooks/useSettings";
import { resolveThreadActionProjectRef } from "~/lib/chatThreadActions";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProjects, readThreadShell } from "~/state/entities";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { defaultProjectFallbackReadyAtom } from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";

/**
 * Where a message from the Platform starts: the project of this Environment's Folder. Without a
 * Folder, the project an ordinary new thread would take, but never "No project".
 */
function messageProject(router: AnyRouter): ScopedProjectRef | null {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const projects = readProjects().filter(
    (project) =>
      project.archivedAt == null &&
      !isScratchProject(project, configs.get(project.environmentId)?.scratchWorkspaceRoot),
  );
  const primary = appAtomRegistry.get(primaryEnvironmentIdAtom);
  const folder = primary === null ? undefined : configs.get(primary)?.lazurioManagedFolder;
  if (folder !== undefined) {
    const project = projects.find(
      (candidate) => candidate.environmentId === primary && candidate.workspaceRoot === folder,
    );
    return project ? scopeProjectRef(project.environmentId, project.id) : null;
  }

  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const drafts = useComposerDraftStore.getState();
  const lastUsed = readLastUsedProjectKey();
  const contextual = resolveThreadActionProjectRef({
    activeThread:
      target?.kind === "server" ? (readThreadShell(target.threadRef) ?? undefined) : undefined,
    activeDraftThread: target?.kind === "draft" ? drafts.getDraftSession(target.draftId) : null,
    defaultProjectRef: null,
    handleNewThread: async () => null,
  });
  return contextual !== null &&
    projects.some(
      ({ environmentId, id }) =>
        environmentId === contextual.environmentId && id === contextual.projectId,
    )
    ? contextual
    : resolveDefaultProjectRef(
        projects,
        useUiStateStore.getState().projectOrder,
        lastUsed,
        appAtomRegistry.get(defaultProjectFallbackReadyAtom(lastUsed)),
        selectProjectGroupingSettings(getClientSettings()),
      );
}

let opening = false;
/** The last message opened. While it waits unchanged and unsent, asking again leads back to it. */
let opened: { readonly draftId: DraftId; readonly text: string } | null = null;

/**
 * Opens a new thread with the text in its composer and sends nothing. A draft that already holds
 * something stays as it is, as the thread then gets a draft of its own. Returns false where no
 * thread could be opened.
 */
export async function openMessage(router: AnyRouter, text: string): Promise<boolean> {
  if (opening) return true;
  opening = true;
  try {
    if (
      opened?.text === text &&
      useComposerDraftStore.getState().getComposerDraft(opened.draftId)?.prompt === text
    ) {
      await router.navigate({ to: "/draft/$draftId", params: { draftId: opened.draftId } });
      return true;
    }
    const project = messageProject(router);
    if (project === null) return false;
    const thread = await createNewThreadHandler(router)(project, { prompt: text });
    if (thread === null) return false;
    opened = { draftId: thread.draftId, text };
    return true;
  } catch {
    return false;
  } finally {
    opening = false;
  }
}

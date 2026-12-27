import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import ChatView from "~/components/ChatView";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import { toastManager } from "~/components/ui/toast";
import { ComposerHandleContext } from "~/composerHandleContext";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { openPanelInPlace, showPanelOnPage, useRightPanelStore } from "~/rightPanelStore";
import { serverEnvironment } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";

/** The thread itself, as T3 shows one inside another page. Loaded with the window. */
export default function CoordinatorChat({
  threadRef,
  thread,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, threadId } = threadRef;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  // The thread has no page of its own, so there is no side panel and no terminal to lead to.
  const unavailable = () =>
    void toastManager.add({
      type: "info",
      title: gt`The Coordinator's window cannot show this.`,
    });
  const showPanel = useEffectEvent(() => {
    const store = useRightPanelStore.getState();
    const panel = store.byThreadKey[scopedThreadKey(threadRef)];
    const surface = panel?.surfaces.find((entry) => entry.id === panel.activeSurfaceId);
    openPanelInPlace(() => store.close(threadRef));
    if (surface?.kind !== "thread") return unavailable();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId: surface.threadId }),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this window with the panel store while it shows the thread
  useEffect(
    () => showPanelOnPage({ environmentId, threadId }, () => showPanel()),
    [environmentId, threadId],
  );

  const folder = config?.lazurioCoordinatorFolder;
  const embedded: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: unavailable,
    runShellCommand: unavailable,
    // The server lists no project for this thread, and the composer sends nothing without one.
    ...(folder && {
      project: {
        environmentId,
        id: thread.projectId,
        title: thread.title,
        workspaceRoot: folder,
        defaultModelSelection: null,
        scripts: [],
        createdAt: thread.createdAt,
        updatedAt: thread.createdAt,
      },
    }),
  };
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={environmentId}
            threadId={threadId}
            routeKind="server"
            embedded={embedded}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}

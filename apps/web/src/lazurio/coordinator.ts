import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { useGT } from "gt-react";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { use } from "react";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useQuietThreadShell } from "~/state/entities";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useUiStateStore } from "~/uiStateStore";
import { closeBuddyWindow } from "./buddyWindow";
import { coordinatorThreadIdAtom } from "./coordinatorThread";
import { ShellPanel } from "./shellPanelState";

/** The Coordinator of the Environment the page comes from, never one of another connection. */
const coordinatorRefAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const threadId = get(coordinatorThreadIdAtom(environmentId));
  return threadId === undefined ? null : scopeThreadRef(environmentId, threadId);
}).pipe(Atom.withLabel("lazurio-coordinator-ref"));

const openAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("lazurio-coordinator-window-open"),
);

/** The workspace area of the window, which focus requests name. */
export const COORDINATOR_AREA = "coordinator";

/** Opens the window over Buddy's. On a phone the focus stays where it is, so no keyboard opens. */
export function openCoordinator({ focus }: { readonly focus: boolean }) {
  closeBuddyWindow();
  appAtomRegistry.set(openAtom, true);
  if (focus)
    requestWorkspaceFocus({ area: COORDINATOR_AREA, selector: '[contenteditable="true"]' });
}

/** Closes the window. What is written in it stays in the thread's draft, and the focus where it is. */
export const closeCoordinator = () => appAtomRegistry.set(openAtom, false);

/**
 * The Coordinator's window: small, over the whole page, or a phone's page over the bottom
 * navigation. The last two cover the chat. The size is the one the person used last.
 */
export function useCoordinator() {
  const ref = useAtomValue(coordinatorRefAtom);
  const open = useAtomValue(openAtom) && ref !== null;
  const isMobile = useMediaQuery("max-md");
  const phone = use(ShellPanel) !== null && isMobile;
  const [large, setLarge] = useLocalStorage("lazurio:coordinator-large", false, Schema.Boolean);
  const full = open && !phone && large;
  return { ref, open, phone, full, covers: full || (open && phone), setLarge };
}

export type CoordinatorSign = "working" | "waiting" | "failed" | "answered";

/** What the figure says about the thread. Null while it has nothing to say. */
export function coordinatorSign(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
  open: boolean,
): CoordinatorSign | null {
  const status = resolveThreadListStatus(thread);
  switch (status) {
    case "approval":
    case "input":
    case "action":
    case "request":
      return "waiting";
    case "failed":
    case "limited":
      return "failed";
    case "preparing":
    case "working":
      return "working";
    default:
  }
  // A thread nobody opened yet has no visit, and its first answer is still news.
  if (!open && hasUnseenCompletion({ ...thread, lastVisitedAt: lastVisitedAt ?? thread.createdAt }))
    return "answered";
  return status === "waiting" ? "working" : null;
}

/** The Coordinator's name with his sign in words, as screen readers hear it, and the sign. */
export function useCoordinatorSign() {
  const gt = useGT();
  const { ref, open } = useCoordinator();
  const thread = useQuietThreadShell(ref);
  const visitedHere = useUiStateStore((state) =>
    ref === null ? undefined : state.threadLastVisitedAtById[scopedThreadKey(ref)],
  );
  const sign =
    thread &&
    coordinatorSign(thread, resolveThreadLastVisitedAt(thread.lastVisitedAt, visitedHere), open);
  const labels = {
    working: gt`Coordinator, working`,
    waiting: gt`Coordinator, waiting for your answer`,
    failed: gt`Coordinator, the answer failed`,
    answered: gt`Coordinator, has a new answer`,
  };
  return { sign, label: sign ? labels[sign] : gt`Coordinator` };
}

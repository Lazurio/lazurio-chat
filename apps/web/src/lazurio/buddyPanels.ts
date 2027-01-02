import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect, useRef } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import {
  selectThreadRightPanelState,
  type ThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { buddyKnownLayout, buddyPanelsOffered, buddyWindowInView } from "./buddySurfaceFrame";
import { useBuddyFrame } from "./useBuddyFrame";

/** Whether this page has room for the right panel and the terminal: not Buddy's small window. */
export function useOffersPanels(): boolean {
  const narrow = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const { framed, mode, layout } = useBuddyFrame();
  return buddyPanelsOffered(framed, buddyKnownLayout(mode, layout), narrow);
}

const CLOSED = selectThreadRightPanelState({}, null);

/**
 * The thread's right panel as the chat shows it. Buddy's small window shows none, whatever the
 * thread holds. What the person opens there, such as a file or the Control Plane, takes the window
 * to full screen, where the panel shows it.
 */
export function useShownRightPanel(
  state: ThreadRightPanelState,
  threadRef: ScopedThreadRef | null,
): ThreadRightPanelState {
  const offered = useOffersPanels();
  const { requestLayout } = useBuddyFrame();
  const key = threadRef === null ? "" : scopedThreadKey(threadRef);
  const opened = useRightPanelStore((store) => store.userActionRevisionByThreadKey[key] ?? 0);
  const seen = useRef({ key, opened });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the page around the window, outside React, for full screen when the person opens something in the panel
  useEffect(() => {
    const before = seen.current;
    seen.current = { key, opened };
    if (offered || !state.isOpen || before.key !== key || before.opened === opened) return;
    requestLayout("fullscreen");
  }, [key, offered, opened, requestLayout, state.isOpen]);
  return offered ? state : CLOSED;
}

/**
 * Whether the open thread counts as looked at. The page around Buddy's window keeps it loaded while
 * it is closed, and his answers would otherwise be read before the person sees them.
 */
export function useThreadInView(): boolean {
  const { framed, shown, context } = useBuddyFrame();
  return buddyWindowInView(framed, shown, context !== null);
}

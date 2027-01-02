import { useSyncExternalStore } from "react";

import { isBuddyWindow } from "./buddyOrigin";
import { type BuddyFrame, startBuddyFrame } from "./buddySurfaceFrame";

let frame: BuddyFrame | null = null;

/** Outside Buddy's window the page never talks to a page around it. */
const NO_FRAME: BuddyFrame = {
  hostOrigin: null,
  context: () => null,
  layout: () => "panel",
  shown: () => null,
  mode: () => null,
  subscribe: () => () => {},
  requestLayout: () => {},
  stop: () => {},
};

/**
 * The frame that Buddy's window stands in. It starts once per page, on first use, and outlives the
 * components that read it, so a page's context is never lost between them.
 */
export const buddyFrame = (): BuddyFrame =>
  isBuddyWindow() ? (frame ??= startBuddyFrame(window)) : NO_FRAME;

/** What the page around Buddy's window said last, and the size the window asked for last. */
export function useBuddyFrame() {
  const current = buddyFrame();
  const context = useSyncExternalStore(current.subscribe, current.context);
  const layout = useSyncExternalStore(current.subscribe, current.layout);
  const shown = useSyncExternalStore(current.subscribe, current.shown);
  const mode = useSyncExternalStore(current.subscribe, current.mode);
  return {
    framed: current.hostOrigin !== null,
    context,
    layout,
    shown,
    mode,
    requestLayout: current.requestLayout,
  };
}

/** Each test opens a page of its own. */
export function __resetBuddyFrameForTests(): void {
  frame?.stop();
  frame = null;
}

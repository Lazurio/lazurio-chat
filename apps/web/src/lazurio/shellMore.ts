import type { AnyRouter } from "@tanstack/react-router";

import { randomUUID } from "~/lib/utils";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The access mark under which the shell's tools were opened over the chat on a phone. */
    shellMore?: string;
  }
}

const ACCESS_MARK = "lazurio:shell-access-mark";

/**
 * A random mark for the tab's current stretch of access, kept over reloads and visits to apps. More
 * opens only from history entries that carry it. Without storage every call gives a new one, so
 * More then stays closed after a reload.
 */
export function shellAccessMark(): string {
  const fresh = randomUUID();
  try {
    const kept = sessionStorage.getItem(ACCESS_MARK);
    if (kept) return kept;
    sessionStorage.setItem(ACCESS_MARK, fresh);
  } catch {
    // Storage is blocked or full.
  }
  return fresh;
}

/** Lost access: no history entry made so far opens More again. */
export function forgetShellAccessMark() {
  try {
    sessionStorage.removeItem(ACCESS_MARK);
  } catch {
    // Nothing was kept.
  }
}

/** More has a history entry of its own, so it closes by going back. */
export function closeShellMore(router: AnyRouter) {
  if (router.state.location.state.shellMore !== undefined) router.history.back();
}

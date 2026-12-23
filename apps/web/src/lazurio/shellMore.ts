import type { AnyRouter } from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The shell connection whose tools cover the chat on a phone. */
    shellMore?: number;
  }
}

/** More has a history entry of its own, so it closes by going back. */
export function closeShellMore(router: AnyRouter) {
  if (router.state.location.state.shellMore !== undefined) router.history.back();
}

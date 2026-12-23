import { useEffect, useState, type ReactNode } from "react";

import { forgetShellAccessMark, shellAccessMark } from "./shellMore";
import { ShellPanel } from "./shellPanelState";

// Served by the Environment on the page's own origin. Chat reads nothing else of the shell.
const SHELL_SCRIPT = "/.lazurio/shell.js";

const loadShell = (): Promise<unknown> => import(/* @vite-ignore */ SHELL_SCRIPT);

/** The addition to the shell's interface version 1 that this layout waits for. */
interface ShellWithPanel {
  /** Reports at once and on every change whether the shell allows and can draw the whole panel. */
  readonly subscribePanel: (listener: (ready: boolean) => void) => () => void;
}

function offersPanel(shell: unknown): shell is ShellWithPanel {
  return (
    typeof shell === "object" &&
    shell !== null &&
    "subscribePanel" in shell &&
    typeof shell.subscribePanel === "function"
  );
}

/**
 * Follows the shell's readiness and switches the whole layout with it. A missing or older shell, a
 * failed load and anything but an explicit `true` leave the standalone layout.
 *
 * Only the signed-in web app mounts it. The desktop app, the hosted app, guest links and pairing
 * have no Environment of their own to ask.
 */
export function ShellPanelHost({
  children,
  load = loadShell,
}: {
  readonly children: ReactNode;
  readonly load?: () => Promise<unknown>;
}) {
  const [panel, setPanel] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the shell script, which loads after the app
  useEffect(() => {
    let stopped = false;
    let unsubscribe: (() => void) | undefined;
    let shell: ShellWithPanel | undefined;
    const disconnect = () => {
      unsubscribe?.();
      unsubscribe = undefined;
      setPanel(null);
    };
    const connect = () => {
      if (stopped || !shell || unsubscribe) return;
      // Not ready before the first `true` is still loading. After it, access was lost.
      let ready = false;
      try {
        unsubscribe = shell.subscribePanel((value) => {
          const next =
            !stopped &&
            value === true &&
            customElements.get("lazurio-tools") !== undefined &&
            customElements.get("lazurio-profile") !== undefined;
          if (next === ready) return;
          ready = next;
          if (!next) forgetShellAccessMark();
          setPanel(next ? shellAccessMark() : null);
        });
      } catch {
        stopped = true;
        setPanel(null);
      }
    };
    // A page restored from the browser's cache starts over, like one that loads again.
    window.addEventListener("pagehide", disconnect);
    window.addEventListener("pageshow", connect);
    void load().then(
      (loaded) => {
        if (offersPanel(loaded)) shell = loaded;
        connect();
      },
      () => {
        // Without the shell the standalone layout stays.
      },
    );
    return () => {
      stopped = true;
      window.removeEventListener("pagehide", disconnect);
      window.removeEventListener("pageshow", connect);
      disconnect();
    };
  }, [load]);

  return <ShellPanel value={panel}>{children}</ShellPanel>;
}

import { useEffect, useState, type ReactNode } from "react";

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
 * Not mounted by the app: wrapping AppRoot in it is the activation, which waits for the shell.
 */
export function ShellPanelHost({
  children,
  load = loadShell,
}: {
  readonly children: ReactNode;
  readonly load?: () => Promise<unknown>;
}) {
  const [panel, setPanel] = useState<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the shell script, which loads after the app
  useEffect(() => {
    let stopped = false;
    let unsubscribe: (() => void) | undefined;
    let connection = 0;
    let ready = false;
    void load()
      .then((shell) => {
        if (stopped || !offersPanel(shell)) return;
        unsubscribe = shell.subscribePanel((value) => {
          const next =
            !stopped &&
            value === true &&
            customElements.get("lazurio-tools") !== undefined &&
            customElements.get("lazurio-profile") !== undefined;
          if (next === ready) return;
          ready = next;
          if (next) connection += 1;
          setPanel(next ? connection : null);
        });
      })
      .catch(() => {
        stopped = true;
        setPanel(null);
      });
    return () => {
      stopped = true;
      unsubscribe?.();
      setPanel(null);
    };
  }, [load]);

  return <ShellPanel value={panel}>{children}</ShellPanel>;
}

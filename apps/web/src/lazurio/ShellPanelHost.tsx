import { useEffect, useState, type ReactNode } from "react";

import { forgetShellAccessMark, shellAccessMark } from "./shellMore";
import { ShellPanel } from "./shellPanelState";
import { loadShell } from "./shellScript";
import { loadedShell } from "./shellStart";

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

const drawsPanel = (ready: unknown): boolean =>
  ready === true &&
  customElements.get("lazurio-tools") !== undefined &&
  customElements.get("lazurio-profile") !== undefined;

/** The panel for the first render, from a shell that has already loaded. */
function firstPanel(): string | null {
  const shell = loadedShell();
  if (!offersPanel(shell)) return null;
  let ready = false;
  try {
    shell.subscribePanel((value) => {
      ready = drawsPanel(value);
    })();
  } catch {
    return null;
  }
  return ready ? shellAccessMark() : null;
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
  const [panel, setPanel] = useState(firstPanel);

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
      let ready: boolean | undefined;
      try {
        unsubscribe = shell.subscribePanel((value) => {
          const next = !stopped && drawsPanel(value);
          if (next === ready) return;
          // Not ready before the first `true` is still loading. After it, access was lost.
          if (ready && !next) forgetShellAccessMark();
          ready = next;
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

import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { FolderIcon, LayoutGridIcon } from "lucide-react";
import { use } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { PANEL_GROUND, type OpenPanelScreen } from "./panelScreens";
import { isScreen, shellDrawsScreens } from "./screens";
import { isNewTab, type ScreenSurface } from "./screenSurface";
import { ScreenView } from "./ScreenView";
import { ShellPanel } from "./shellPanelState";

/** A screen of the Platform in a thread's right panel. Its place belongs to the thread's tab. */
export function PanelScreen({
  threadRef,
  surface,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly surface: ScreenSurface;
}) {
  // The panel draws the New tab itself, from the actions it has.
  if (isNewTab(surface)) return null;
  return (
    <div className={cn(PANEL_GROUND, "flex min-h-0 flex-1 flex-col")}>
      <ScreenView
        screen={isScreen(surface.screen) ? surface.screen : undefined}
        at={surface.at}
        onNavigate={(at) => useRightPanelStore.getState().openScreen(threadRef, surface.screen, at)}
      />
    </div>
  );
}

export function ScreenTabIcon({ surface }: { readonly surface: ScreenSurface }) {
  const Icon = surface.screen === "files" ? FolderIcon : LayoutGridIcon;
  return <Icon className="size-3 shrink-0" />;
}

/** Opens a screen or the New tab beside the thread. */
export function useAddPanelScreen(threadRef: ScopedThreadRef | null) {
  const open = useStableCallback((...[screen, at]: Parameters<OpenPanelScreen>) => {
    if (threadRef) useRightPanelStore.getState().openScreen(threadRef, screen, at);
  });
  return threadRef === null ? undefined : open;
}

/** Whether the shell offers its screens now. */
export const useOffersScreens = () => use(ShellPanel) !== null && shellDrawsScreens();

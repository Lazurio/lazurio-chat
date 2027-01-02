import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { CircleDotIcon, FolderIcon, LayoutGridIcon } from "lucide-react";
import { use } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { lazyPanel } from "~/lib/lazyPanel";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { APPROVALS, PANEL_GROUND, type OpenPanelScreen } from "./panelScreens";
import { isScreen, shellDrawsScreens } from "./screens";
import { isNewTab, type ScreenSurface } from "./screenSurface";
import { ScreenView } from "./ScreenView";
import { ShellPanel } from "./shellPanelState";

const ApprovalsTab = lazyPanel(async () => ({
  default: (await import("./ApprovalsPage")).ApprovalsTab,
}));

/** A screen of Lazurio in a thread's right panel. Its place belongs to the thread's tab. */
export function PanelScreen({
  threadRef,
  surface,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly surface: ScreenSurface;
}) {
  // The panel draws the New tab itself, from the actions it has.
  if (isNewTab(surface)) return null;
  const onNavigate = (at: string) =>
    useRightPanelStore.getState().openScreen(threadRef, surface.screen, at);
  return (
    <div className={cn(PANEL_GROUND, "flex min-h-0 flex-1 flex-col")}>
      {surface.screen === APPROVALS ? (
        <ApprovalsTab at={surface.at} onNavigate={onNavigate} />
      ) : (
        <ScreenView
          screen={isScreen(surface.screen) ? surface.screen : undefined}
          at={surface.at}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}

export function ScreenTabIcon({ surface }: { readonly surface: ScreenSurface }) {
  const Icon =
    surface.screen === APPROVALS
      ? CircleDotIcon
      : surface.screen === "files"
        ? FolderIcon
        : LayoutGridIcon;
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

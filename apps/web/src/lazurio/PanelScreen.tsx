import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { FolderIcon, LayoutGridIcon } from "lucide-react";
import { use } from "react";

import { useRightPanelStore } from "~/rightPanelStore";
import { isScreen, type Screen, shellDrawsScreens } from "./screens";
import type { ScreenSurface } from "./screenSurface";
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
  return (
    <ScreenView
      screen={isScreen(surface.screen) ? surface.screen : undefined}
      at={surface.at}
      onNavigate={(at) => useRightPanelStore.getState().openScreen(threadRef, surface.screen, at)}
    />
  );
}

export function ScreenTabIcon({ surface }: { readonly surface: ScreenSurface }) {
  const Icon = surface.screen === "files" ? FolderIcon : LayoutGridIcon;
  return <Icon className="size-3 shrink-0" />;
}

/** Opens a screen beside the thread, or undefined where the shell offers none. */
export function useAddPanelScreen(threadRef: ScopedThreadRef | null) {
  const offered = use(ShellPanel) !== null && shellDrawsScreens();
  if (threadRef === null || !offered) return undefined;
  return (screen: Screen) => useRightPanelStore.getState().openScreen(threadRef, screen);
}

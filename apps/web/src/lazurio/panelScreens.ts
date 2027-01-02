import { msg } from "gt-react";
import { CircleDotIcon, FolderIcon, LayoutGridIcon } from "lucide-react";

import type { Screen } from "./screens";
import { isNewTab, type NEW_TAB, type ScreenSurface } from "./screenSurface";

/** Chat's own Approvals, which the shell does not draw. */
export const APPROVALS = "approvals";

/** Shows a screen at a place in it, or the New tab, in a thread's panel. */
export type OpenPanelScreen = (
  screen: Screen | typeof APPROVALS | typeof NEW_TAB,
  at?: string,
) => void;

/**
 * The right panel stands on the sidebar's color. Given to what Lazurio puts into it, the frame of a
 * screen included. T3's own surfaces keep the page's.
 */
export const PANEL_GROUND =
  "bg-background [--app-chrome-background:var(--sidebar)] [--background:var(--sidebar)]";

/** The screens that the New tab offers, in its order. */
const PANEL_SCREENS = [
  { screen: APPROVALS, label: msg("Approvals"), icon: CircleDotIcon, shortcut: "V" },
  { screen: "apps", label: msg("Apps"), icon: LayoutGridIcon, shortcut: "O" },
  // Beside T3's own Files, which are the project's.
  { screen: "files", label: msg("Lazurio Files"), icon: FolderIcon, shortcut: "Z" },
] as const satisfies ReadonlyArray<{
  readonly screen: Screen | typeof APPROVALS;
  readonly [key: string]: unknown;
}>;

export const screenTabLabel = (surface: ScreenSurface) =>
  isNewTab(surface)
    ? msg("New tab")
    : (PANEL_SCREENS.find(({ screen }) => screen === surface.screen)?.label ?? "Lazurio");

/** The New tab's actions for the screens, none where the shell offers no screens. */
export const panelScreenActions = (add: OpenPanelScreen | undefined) =>
  add === undefined
    ? []
    : PANEL_SCREENS.map(({ screen, label, icon, shortcut }) => ({
        label,
        icon,
        shortcut,
        available: true as const,
        disabledReason: "",
        onClick: () => add(screen),
      }));
